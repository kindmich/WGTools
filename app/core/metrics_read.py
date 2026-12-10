"""Read the existing minute-resolution host history without launching a helper.

The native sampler writes by atomic os.replace; a reader sees the old or the
new complete file. Keep the helper's 24h window and output schema intact.
"""
import json
import math
import time
from pathlib import Path

METRICS_HISTORY_PATH = Path('/var/lib/wgtools/metrics-history.json')
METRICS_HISTORY_SECONDS = 24 * 60 * 60
METRICS_HISTORY_SAMPLE_SECONDS = 60

def metrics_history():
    try:
        raw = json.loads(METRICS_HISTORY_PATH.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        raw = []
    now = int(time.time())
    result = []
    if isinstance(raw, list):
        for item in raw:
            if not isinstance(item, dict):
                continue
            try:
                ts = int(item.get('timestamp') or 0)
                if ts < now - METRICS_HISTORY_SECONDS or ts > now + 300:
                    continue
                point = {
                    'timestamp': ts,
                    'cpu': round(float(item.get('cpu') or 0.0), 1),
                    'memory': round(float(item.get('memory') or 0.0), 1),
                    'rx': round(max(0.0, float(item.get('rx') or 0.0)), 1),
                    'tx': round(max(0.0, float(item.get('tx') or 0.0)), 1),
                }
                if all(math.isfinite(value) for value in point.values()):
                    result.append(point)
            except (TypeError, ValueError, OverflowError):
                continue
    result.sort(key=lambda item: item['timestamp'])
    return {'ok': True, 'window_seconds': METRICS_HISTORY_SECONDS,
            'sample_seconds': METRICS_HISTORY_SAMPLE_SECONDS, 'history': result[-1600:]}
