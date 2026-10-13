"""Run only the Flask web UI, without connecting to Discord.

For working on the frontend: the bot shows as offline and Garmin control is
unavailable, everything else reads the database as usual. Point it at a copy of
data/, never at the live one - saving settings here writes to that database.

    docker run --rm -p 9090:9090 -v "$(pwd)":/app -v /path/to/data-copy:/app/data \
        -w /app --entrypoint python dc_voice_monitor scripts/dev_web.py

Then `npm run dev` in frontend/ (proxies /api to port 9090), or build the
frontend and open http://localhost:9090/v2/.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main  # noqa: E402

if __name__ == "__main__":
    main.init_user_log_db()
    port = int(os.environ.get("DEV_WEB_PORT", "9090"))
    main.serve(main.app, host="0.0.0.0", port=port, threads=4)
