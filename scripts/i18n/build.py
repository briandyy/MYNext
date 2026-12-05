import json, sys, os
def unflatten(flat):
    out = {}
    for k, v in flat.items():
        parts = k.split('.')
        cur = out
        for p in parts[:-1]:
            cur = cur.setdefault(p, {})
            assert isinstance(cur, dict), k
        assert parts[-1] not in cur, k
        cur[parts[-1]] = v
    return out
def write(lang, flat):
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'locales', lang, 'common.json')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(unflatten(flat), f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(lang, len(flat))

def from_base(lang, en_flat, base_map):
    import re
    out = {}
    missing = []
    for k in en_flat:
        b = re.sub(r'_(one|other)$', '', k)
        if b not in base_map:
            missing.append(b); continue
        if k.endswith('_one'):
            continue
        out[(b + '_other') if k.endswith('_other') else b] = base_map[b]
    if missing:
        raise SystemExit(f'{lang} missing: {sorted(set(missing))}')
    extra = set(base_map) - {re.sub(r'_(one|other)$', '', k) for k in en_flat}
    if extra:
        raise SystemExit(f'{lang} extra: {sorted(extra)}')
    write(lang, out)
