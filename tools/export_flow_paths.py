"""From the repository root run: python -m tools.export_flow_paths

Export only the joint counts needed by the Sankey ribbons. The public research
API publishes the two adjacent margins. The client checks both before using
these snapshot-specific joint counts. No database service or write is needed.
"""

import json
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

from backend.research_api import DOCUMENTED_IDENTITY, OPEN_STATUSES, WORKING_STATUSES, breed_group


ROOT = Path(__file__).resolve().parents[1]


def export():
    with ZipFile(ROOT / 'data' / 'catalogue.mongodb.zip') as archive:
        with archive.open('collections/releases.jsonl') as rows:
            dates = sorted({json.loads(row)['catalogue_as_of'] for row in rows})[-2:]
        first, last = dates
        pairs = {}
        with archive.open('collections/observations.jsonl') as rows:
            for line in rows:
                row = json.loads(line)
                day = row['snapshot_date']
                if (day not in dates or row['visibility'] != 'seen' or row['species'] not in {'cat', 'dog'}
                        or row['identity_confidence'] not in DOCUMENTED_IDENTITY or not row.get('source_url')):
                    continue
                pair = pairs.setdefault(row['listing_id'], {})
                if day in pair:
                    raise ValueError(f"Ambiguous observations for {row['listing_id']} on {day}")
                pair[day] = row
    counts = Counter()
    for pair in pairs.values():
        early, late = pair.get(first), pair.get(last)
        if not early or not late or early['adoption_status'] not in OPEN_STATUSES or late['adoption_status'] not in WORKING_STATUSES:
            continue
        if any(early[key] != late[key] for key in ('organisation_id', 'species')):
            raise ValueError(f"Filter identity changed for {early['listing_id']}")
        breed = breed_group(late.get('breed_raw') or early.get('breed_raw'))
        counts[(early['organisation_id'], early['species'], early['adoption_status'], breed, late['adoption_status'])] += 1
    lines = [
        '// Generated from data/catalogue.mongodb.zip by python -m tools.export_flow_paths.',
        f'export const flowSnapshotDates = {json.dumps(dates)};',
        '// Each row is [organisation, species, first status, breed group, last status, listing count].',
        'export const flowPathCounts = [',
        *(f'  {json.dumps([*path, count])},' for path, count in sorted(counts.items())),
        '];',
    ]
    (ROOT / 'static' / 'flow-paths.js').write_text('\n'.join(lines) + '\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    export()
