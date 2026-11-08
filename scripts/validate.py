"""Validate the launcher data without third-party dependencies."""
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

root = Path(__file__).resolve().parents[1]
data = json.loads((root / 'dist/chats.json').read_text(encoding='utf-8'))
ids = set()
links = set()

def check_entry(entry, size):
    assert isinstance(entry, list) and len(entry) == size, 'Invalid entry shape'
    assert all(isinstance(v, str) for v in entry), 'Entry values must be strings'
    assert entry[0].strip() and entry[1].strip(), 'Icon and title are required'
    url = urlsplit(entry[-1])
    assert url.scheme == 'https' and url.hostname and not url.username and not url.password, 'Expected HTTPS URL without credentials'
    assert entry[-1] not in links, 'Duplicate URL: ' + entry[-1]
    links.add(entry[-1])

for entry in data['projects']:
    check_entry(entry, 3)
for group in data['groups']:
    assert re.fullmatch(r'[a-z][a-z0-9-]*', group['id']), 'Invalid group ID'
    assert group['id'] != 'all' and group['id'] not in ids, 'Duplicate/reserved group ID'
    ids.add(group['id'])
    assert isinstance(group['name'], str) and group['name'].strip()
    assert isinstance(group['icon'], str) and group['icon'].strip()
    for entry in group['items']:
        check_entry(entry, 4)
print(f"OK: {len(data['projects'])} projects, {len(ids)} groups, {sum(len(g['items']) for g in data['groups'])} chats")
