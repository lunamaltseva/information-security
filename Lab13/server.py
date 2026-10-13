import os
from datetime import datetime, timezone

from flask import (
    Flask,
    render_template,
    request,
    redirect,
    url_for,
)

app = Flask(__name__)

CAPTURE_FILE = os.path.join(os.path.dirname(__file__), "captured_submissions.txt")

def record_submission(string: str) -> None:
    entry = (
        f"timestamp : {datetime.now(timezone.utc).isoformat()}\n"
        f"source_ip : {request.remote_addr}\n"
        f"user_agent: {request.headers.get('User-Agent', '-')}\n"
        f"username  : {string!r}"
    )
    with open(CAPTURE_FILE, "a", encoding="utf-8") as fh:
        fh.write(entry)

@app.route("/message", methods=["POST"])
def receive_message():
    text = request.get_data(as_text=True)
    record_submission(text);

    print(f"Received: {text}")
    return {"status": "ok", "received": text}, 200

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)