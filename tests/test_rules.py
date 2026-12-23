"""Static checks for the hard rules in CLAUDE.md.

Reads files only, so it runs anywhere (Python 3.8+, no dependencies):
    python -m unittest tests.test_rules
Rules that need the running app (async views, access groups) are in test_api.py.
"""
import ast
import glob
import os
import re
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


def files(*patterns):
    found = []
    for pattern in patterns:
        found += glob.glob(os.path.join(ROOT, pattern), recursive=True)
    return sorted(found)


def find(pattern, paths):
    """'file:line: text' for every match, to make failures readable."""
    hits = []
    for path in paths:
        text = read(path)
        for match in re.finditer(pattern, text):
            line = text.count('\n', 0, match.start()) + 1
            hits.append('%s:%d: %s' % (os.path.relpath(path, ROOT), line, match.group(0)[:100]))
    return hits


class TestFrontendRules(unittest.TestCase):

    def test_no_external_assets(self):
        """Nothing is loaded from a CDN - works offline, leaks no visitor IPs."""
        # dist/ is only there after a build; CI builds before running this.
        pages = files('templates/**/*.html', 'frontend/index.html', 'frontend/src/**/*.ts*', 'frontend/dist/*.html')
        styles = pages + files('frontend/src/**/*.css', 'frontend/dist/assets/*.css')
        self.assertTrue(pages)
        hits = find(r'<(?:script|img|audio|video|source|iframe)\b[^>]*\ssrc=["\'{`]*(?:https?:)?//[^"\'\s>]+', pages)
        hits += find(r'<link\b[^>]*\shref=["\'](?:https?:)?//[^"\'\s>]+', pages)
        hits += find(r'(?:from|import)\s*\(?["\']https?://[^"\']+', pages)
        hits += find(r'@import\s+(?:url\()?["\']?(?:https?:)?//[^"\')\s]+', styles)
        hits += find(r'url\(\s*["\']?(?:https?:)?//[^"\')\s]+', styles)
        self.assertEqual(hits, [], 'External assets found, bundle them instead')

    def test_popover_next(self):
        """Blueprint's legacy Popover renders in the top-left corner under React 19."""
        sources = files('frontend/src/**/*.ts*')
        self.assertTrue(sources)
        hits = find(r'import\s*\{[^}]*\bPopover\b[^}]*\}\s*from\s*["\']@blueprintjs/core', sources)
        self.assertEqual(hits, [], 'Use PopoverNext')

    def test_discord_ids_are_not_numbers(self):
        """64-bit snowflakes lose digits as JavaScript numbers."""
        sources = files('frontend/src/**/*.ts*')
        hits = find(r'\b(?:id|\w+_id|\w+Id)\??:\s*number\b', sources)
        hits += find(r'\b(?:Number|parseInt|parseFloat)\(\s*[\w.]*(?:\bid|_id|Id)\b', sources)
        self.assertEqual(hits, [], 'Keep Discord IDs as strings')


class TestTestRules(unittest.TestCase):

    def test_no_in_memory_database(self):
        """main.py opens a connection per operation; each would get its own empty database."""
        forbidden = ':mem' + 'ory:'
        hits = []
        for path in files('tests/**/*.py'):
            for node in ast.walk(ast.parse(read(path))):
                if isinstance(node, ast.Constant) and node.value in (forbidden, 'file:' + forbidden):
                    hits.append('%s:%d' % (os.path.relpath(path, ROOT), node.lineno))
        self.assertEqual(hits, [], 'Use a temporary database file')


class TestComposeRules(unittest.TestCase):

    def services(self, path):
        """{name: text} per service. No YAML parser in the image, so go by indentation."""
        text = re.sub(r'(?m)(^|\s)#.*$', '', read(path))
        section = re.search(r'(?ms)^services:[ \t]*\n(.*?)(?=^\S|\Z)', text).group(1)
        parts = re.split(r'(?m)^  ([\w-]+):[ \t]*$', section)
        return dict(zip(parts[1::2], parts[2::2]))

    def test_restart_and_data_mount(self):
        """The restart button exits with 0 and relies on unless-stopped to come back."""
        # Overrides are host-specific and only hold the differences.
        paths = [p for p in files('docker-compose*.yml') if '.override.' not in p]
        self.assertTrue(paths)
        for path in paths:
            services = self.services(path)
            self.assertIn('dc_voice_monitor', services)
            for name, body in services.items():
                with self.subTest(file=os.path.basename(path), service=name):
                    self.assertRegex(body, r'(?m)^    restart: ["\']?unless-stopped["\']?\s*$')
                    self.assertNotIn('restart_policy:', body, 'deploy.restart_policy overrides restart')
                    self.assertRegex(body, r'(?m)^\s+- ["\']?\./data/?:/app/data/?["\']?\s*$')


class TestPublicRepository(unittest.TestCase):
    """The repository is public: no secrets, server IDs or internal addresses."""

    EXAMPLE_IDS = {'123456789012345678', '987654321098765432'}
    PATTERNS = {
        'Discord token': r'\b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}',
        'Discord webhook': r'discord(?:app)?\.com/api/webhooks/\d+/[\w-]+',
        'private key': r'-----BEGIN [A-Z ]*PRIVATE KEY',
        'API key': r'\b(?:sk-[\w-]{20,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|AIza[\w-]{35}|AKIA[0-9A-Z]{16})',
        'private IP': r'\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b',
        'Discord ID': r'(?<![\w.])\d{17,20}(?![\w.])',
    }
    PRIVATE_FILES = {'.env', 'CLAUDE.local.md', 'docker-compose.override.yml', '.claude/settings.local.json'}

    def tracked(self):
        try:
            # safe.directory: in the container the checkout belongs to another user
            out = subprocess.run(['git', '-c', 'safe.directory=*', 'ls-files', '-co', '--exclude-standard'],
                                 cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True).stdout
        except (OSError, subprocess.CalledProcessError):
            self.skipTest('needs git')
        return [name for name in out.decode().splitlines() if os.path.isfile(os.path.join(ROOT, name))]

    def test_private_files_are_not_tracked(self):
        names = self.tracked()
        self.assertEqual([n for n in names if n in self.PRIVATE_FILES or n.startswith('data/')], [])

    def test_no_secrets_or_internals(self):
        hits = []
        for name in self.tracked():
            if name.endswith('package-lock.json'):
                continue
            with open(os.path.join(ROOT, name), encoding='utf-8', errors='replace') as handle:
                text = handle.read()
            for kind, pattern in self.PATTERNS.items():
                for match in re.finditer(pattern, text):
                    if match.group(0) not in self.EXAMPLE_IDS:
                        # The value itself stays out of the public CI log.
                        hits.append('%s:%d: %s' % (name, text.count('\n', 0, match.start()) + 1, kind))
        self.assertEqual(hits, [])


if __name__ == '__main__':
    unittest.main()
