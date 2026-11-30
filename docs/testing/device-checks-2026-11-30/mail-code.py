# Одноразовый помощник живых проверок: достаёт свежий код входа Wynd
# из тестового почтового ящика (учётки — myenv/wynd/credentials.txt).
# Печатает только код и дату письма; пароль в вывод не попадает.
import email
import imaplib
import re
import sys
from email.header import decode_header

CREDS = "D:/Local/Git/myenv/wynd/credentials.txt"


def read_box():
    text = open(CREDS, encoding="utf-8").read()
    block = text.split("Тестовый почтовый ящик", 1)[1]
    block = block.split("\n#", 1)[0]
    box = {}
    for line in block.splitlines():
        if "mail" in line.lower() and "login" in line.lower():
            box["user"] = line.split(":", 1)[1].strip()
        elif "assword" in line.lower() or "ароль" in line.lower():
            box["password"] = line.split(":", 1)[1].strip()
        elif "IMAP" in line:
            box["host"] = line.split(":", 1)[1].strip()
    return box


def main():
    box = read_box()
    conn = imaplib.IMAP4_SSL(box["host"], 993)
    conn.login(box["user"], box["password"])
    conn.select("INBOX")
    # Поиск по русской теме через SEARCH недоступен (ASCII) — берём
    # последние письма и отбираем по теме здесь.
    _, data = conn.search(None, "ALL")
    ids = data[0].split()
    msg = None
    for num in reversed(ids[-20:]):
        _, msgdata = conn.fetch(num, "(RFC822)")
        cand = email.message_from_bytes(msgdata[0][1])
        subj = cand.get("Subject", "")
        parts = decode_header(subj)
        subj = "".join(
            p.decode(e or "utf-8", "replace") if isinstance(p, bytes) else p for p, e in parts
        )
        if "Код входа" in subj:
            msg = cand
            break
    if msg is None:
        print("NO-MAIL")
        return 1
    date = msg.get("Date", "?")
    body = ""
    for part in msg.walk():
        if part.get_content_type() == "text/plain":
            body = part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace")
            break
    m = re.search(r"\b(\d{6})\b", body)
    conn.logout()
    if not m:
        print("NO-CODE", date)
        return 1
    print(m.group(1), "|", date)
    return 0


if __name__ == "__main__":
    sys.exit(main())
