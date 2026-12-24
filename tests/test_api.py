"""Tests for the web server: the JSON API and the serving of the React app.

Needs Python 3.10+ like test_main, so run it in the container:
    docker run --rm -v "$(pwd)":/app -v /some/scratch/dir:/app/data -w /app --entrypoint python dc_voice_monitor -m unittest tests.test_api
"""
import inspect
import os
import re
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, os.path.abspath(os.path.dirname(os.path.dirname(__file__))))

import main
import config_loader as cfg

GROUPS = main.AUTHENTIK_GROUPS_HEADER


class ApiTestCase(unittest.TestCase):

    def setUp(self):
        handle, self.db_path = tempfile.mkstemp(suffix='.db')
        os.close(handle)
        # main.sqlite3 is the sqlite3 module itself, so this also redirects
        # config_loader's connections. Keep the real connect to avoid recursion.
        real_connect = sqlite3.connect
        self.connect_patcher = patch(
            'main.sqlite3.connect',
            side_effect=lambda *args, **kwargs: real_connect(self.db_path))
        self.connect_patcher.start()
        main.init_user_log_db()

        self.logger_patcher = patch('main.logger', MagicMock())
        self.logger_patcher.start()

        self.original_bot = main.bot
        main.bot = MagicMock()
        main.bot.is_ready.return_value = False
        main.garmin_manager = None

        # Every area open, as on a fresh install.
        for name in ('ACCESS_GROUP', 'JOIN_LOGS_GROUP', 'SETTINGS_GROUP',
                     'BOT_CONTROL_GROUP', 'RECORDINGS_GROUP'):
            setattr(cfg, name, '')

        self.client = main.app.test_client()

    def tearDown(self):
        main.bot = self.original_bot
        self.logger_patcher.stop()
        self.connect_patcher.stop()
        os.unlink(self.db_path)
        cfg.load_all_settings()


class TestSessionAndAccess(ApiTestCase):

    def test_session_reports_flags(self):
        cfg.SETTINGS_GROUP = 'discord_Administrator'
        response = self.client.get('/api/session', headers={GROUPS: 'discord_User+',
                                                            main.AUTHENTIK_USER_HEADER: 'bob'})
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(data['username'], 'bob')
        self.assertEqual(data['groups'], ['discord_User+'])
        self.assertFalse(data['can_settings'])
        self.assertTrue(data['can_join_logs'])

    def test_forbidden_api_call_returns_json(self):
        cfg.JOIN_LOGS_GROUP = 'discord_Administrator'
        response = self.client.get('/api/logs', headers={GROUPS: 'discord_User+'})
        self.assertEqual(response.status_code, 403)
        data = response.get_json()
        self.assertFalse(data['success'])
        self.assertEqual(data['allowed_groups'], ['discord_Administrator'])

    def test_forbidden_page_stays_html(self):
        cfg.ACCESS_GROUP = 'discord_Administrator'
        response = self.client.get('/settings', headers={GROUPS: '<b>User</b>', main.AUTHENTIK_USER_HEADER: 'bob'})
        self.assertEqual(response.status_code, 403)
        self.assertIn('text/html', response.content_type)
        page = response.get_data(as_text=True)
        self.assertIn('discord_Administrator', page)
        self.assertNotIn('<b>User</b>', page)

    def test_general_access_gates_api(self):
        cfg.ACCESS_GROUP = 'discord_Member'
        response = self.client.get('/api/session', headers={GROUPS: 'someone_else'})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.get_json()['error'], 'forbidden')


class TestRouteRules(ApiTestCase):
    """Hard rules from CLAUDE.md that apply to every route."""

    # A new route has to be added to one of these two, so its access is a decision.
    PROTECTED = {
        '/api/logs': 'JOIN_LOGS_GROUP',
        '/api/settings': 'SETTINGS_GROUP',
        '/api/restart': 'BOT_CONTROL_GROUP',
        '/cleanup/run': 'BOT_CONTROL_GROUP',
        '/api/recordings': 'RECORDINGS_GROUP',
        '/download_recording/<filename>': 'RECORDINGS_GROUP',
        '/garmin/start': 'RECORDINGS_GROUP',
        '/garmin/stop': 'RECORDINGS_GROUP',
        '/garmin/save': 'RECORDINGS_GROUP',
        '/garmin/autojoin': 'RECORDINGS_GROUP',
        '/garmin/stt_output': 'RECORDINGS_GROUP',
    }
    # Only behind the general access group.
    GENERAL = {'/', '/<path:path>', '/cleanup/stats', '/api/session', '/api/overview', '/api/statistics'}
    EXEMPT = {'/status'}

    def requests(self, rules):
        """(path, method) for every route in rules."""
        for rule in main.app.url_map.iter_rules():
            if rule.rule in rules:
                for method in rule.methods - {'HEAD', 'OPTIONS'}:
                    yield rule.rule, re.sub(r'<[^>]+>', 'x', rule.rule), method

    def test_no_async_views(self):
        """Flask has no async extra here: an async view is a 500 for everyone."""
        views = [name for name, view in main.app.view_functions.items() if inspect.iscoroutinefunction(view)]
        self.assertEqual(views, [])

    def test_every_route_is_classified(self):
        rules = {rule.rule for rule in main.app.url_map.iter_rules()}
        self.assertEqual(rules, set(self.PROTECTED) | self.GENERAL | self.EXEMPT)

    def test_protected_routes_check_their_group(self):
        for rule, path, method in self.requests(self.PROTECTED):
            setting = self.PROTECTED[rule]
            with self.subTest(rule=rule, method=method), patch.object(cfg, setting, 'discord_Administrator'):
                response = self.client.open(path, method=method, headers={GROUPS: 'discord_User+'})
                self.assertEqual(response.status_code, 403)

    def test_general_access_covers_everything_but_status(self):
        with patch.object(cfg, 'ACCESS_GROUP', 'discord_Member'):
            for rule, path, method in self.requests(set(self.PROTECTED) | self.GENERAL):
                with self.subTest(rule=rule, method=method):
                    response = self.client.open(path, method=method, headers={GROUPS: 'someone_else'})
                    self.assertEqual(response.status_code, 403)
            self.assertNotEqual(self.client.get('/status', headers={GROUPS: 'someone_else'}).status_code, 403)


class TestDataEndpoints(ApiTestCase):

    def test_logs_keep_snowflakes_as_strings(self):
        main.log_voice_event(123456789012345678, 'alice', 987654321098765432, 'General', 'join')
        data = self.client.get('/api/logs').get_json()
        self.assertTrue(data['success'])
        self.assertEqual(data['total_rows'], 1)
        self.assertEqual(data['logs'][0][0], '123456789012345678')
        self.assertEqual(data['logs'][0][4], '987654321098765432')

    def test_overview_without_ready_bot(self):
        data = self.client.get('/api/overview').get_json()
        self.assertTrue(data['success'])
        self.assertFalse(data['bot_ready'])
        self.assertIsNone(data['latency_ms'])
        self.assertIn('garmin_health', data['status'])

    def test_statistics(self):
        data = self.client.get('/api/statistics?period=7d').get_json()
        self.assertTrue(data['success'])
        self.assertEqual(data['stats']['period']['key'], '7d')

    def test_recordings_hide_server_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            open(os.path.join(tmp, 'recording_03.08.2025_08-53.mp3'), 'wb').close()
            open(os.path.join(tmp, 'recording_03.08.2025_08-53_user_alice.mp3'), 'wb').close()
            with patch.object(main, 'GARMIN_OUTPUT_DIR', tmp):
                data = self.client.get('/api/recordings').get_json()
        self.assertEqual(len(data['groups']), 1)
        recordings = data['groups'][0]['recordings']
        self.assertEqual([r['recording_type'] for r in recordings], ['mixed', 'individual'])
        self.assertNotIn('path', recordings[0])

    def test_recordings_group_usernames_with_underscores(self):
        with tempfile.TemporaryDirectory() as tmp:
            for name in ('recording_05.10.2026_21-40.mp3',
                         'recording_05.10.2026_21-40_user_vex_99.mp3',
                         'recording_05.10.2026_21-40_user_nightowl.mp3'):
                open(os.path.join(tmp, name), 'wb').close()
            with patch.object(main, 'GARMIN_OUTPUT_DIR', tmp):
                groups = self.client.get('/api/recordings').get_json()['groups']
        self.assertEqual([g['base_filename'] for g in groups], ['recording_05.10.2026_21-40'])
        self.assertEqual(sorted(r['username'] for r in groups[0]['recordings'] if r['username']),
                         ['nightowl', 'vex_99'])


class TestSettings(ApiTestCase):

    def test_get_uses_form_field_names(self):
        data = self.client.get('/api/settings').get_json()
        self.assertIn('afk_timer_minutes', data['values'])
        self.assertIn('access_group', data['values'])
        self.assertNotIn('discord_token_display', data['values'])
        self.assertIn('token_display', data)

    def test_roundtrip_saves_values(self):
        values = self.client.get('/api/settings').get_json()['values']
        values['afk_timer_minutes'] = '25'
        values['access_group'] = ' discord_Member '
        values['temp_dave_fix'] = True
        response = self.client.post('/api/settings', json=values)
        self.assertEqual(response.status_code, 200)
        saved = response.get_json()
        self.assertEqual(saved['values']['afk_timer_minutes'], '25')
        self.assertEqual(saved['values']['access_group'], 'discord_Member')
        self.assertEqual(saved['values']['temp_dave_fix'], 'true')
        self.assertIn('message', saved)

    def test_empty_channel_id_is_stored_as_none(self):
        values = self.client.get('/api/settings').get_json()['values']
        values['join_logs_id'] = ''
        self.client.post('/api/settings', json=values)
        self.assertEqual(cfg.get_setting(cfg.DB_KEY_JOIN_LOGS_ID), 'None')

    def test_restart_without_loop_fails_cleanly(self):
        main.bot.loop = None
        response = self.client.post('/api/restart')
        self.assertEqual(response.status_code, 500)
        self.assertFalse(response.get_json()['success'])


class TestUiServing(ApiTestCase):

    def test_spa_fallback_and_assets(self):
        with tempfile.TemporaryDirectory() as dist:
            os.makedirs(os.path.join(dist, 'assets'))
            with open(os.path.join(dist, 'index.html'), 'w') as f:
                f.write('<div id="root"></div>')
            with open(os.path.join(dist, 'assets', 'app-abc.js'), 'w') as f:
                f.write('console.log(1)')
            with patch.object(main, 'FRONTEND_DIST_DIR', dist):
                page = self.client.get('/statistics')
                asset = self.client.get('/assets/app-abc.js')
                missing = self.client.get('/assets/gone.js')
                page_body, asset_body = page.get_data(as_text=True), asset.get_data(as_text=True)
                page.close(); asset.close(); missing.close()
        self.assertEqual(page.status_code, 200)
        self.assertIn('root', page_body)
        self.assertEqual(asset.status_code, 200)
        self.assertIn('console.log', asset_body)
        self.assertEqual(missing.status_code, 404)

    def test_unknown_endpoint_is_not_the_app(self):
        for path in ('/api/nope', '/garmin/start', '/download_recording/a/b'):
            with self.subTest(path=path), tempfile.TemporaryDirectory() as dist:
                open(os.path.join(dist, 'index.html'), 'w').close()
                with patch.object(main, 'FRONTEND_DIST_DIR', dist):
                    self.assertEqual(self.client.get(path).status_code, 404)

    def test_old_addresses_redirect(self):
        for old, new in (('/v2', '/'), ('/v2/', '/'), ('/v2/logs', '/logs'),
                         ('/v2/statistics?period=7d', '/statistics?period=7d'),
                         ('/view_join_logs', '/logs'), ('/garmin_recordings', '/recordings'),
                         ('/v2/%2F%2Fevil.example', '/evil.example'), ('/v2/%5C%5Cevil.example', '/evil.example'),
                         # Browsers drop raw tabs, which would leave //evil.example
                         ('/v2/%09/evil.example', '/%09/evil.example')):
            with self.subTest(old=old):
                response = self.client.get(old)
                self.assertEqual(response.status_code, 302)
                self.assertEqual(response.headers['Location'], new)

    def test_unbuilt_frontend(self):
        with tempfile.TemporaryDirectory() as dist, patch.object(main, 'FRONTEND_DIST_DIR', dist):
            self.assertEqual(self.client.get('/').status_code, 503)


if __name__ == '__main__':
    unittest.main()
