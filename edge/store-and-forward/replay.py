#!/usr/bin/env python3
# ==========================================================================
# 边缘网关断网补传示例
# 用法：
#   1. 边缘网关断网期间，遥测写入本地 SQLite（见 node-red-flow.json）。
#   2. 网络恢复后运行：python3 replay.py --broker emqx.example.com --db /opt/edge/cache.db
# 逻辑：按时间戳正序读取未上传记录 → 发布到 EMQX → 标记为已上传。
# 后端入库按 (asset_code, metric_name, ts) 幂等，重复补传不会导致脏数据。
# ==========================================================================
import argparse
import json
import sqlite3
import time
from datetime import datetime, timezone

try:
    import paho.mqtt.client as mqtt
except ImportError:
    raise SystemExit("请先安装 paho-mqtt: pip install paho-mqtt")


def parse_args():
    p = argparse.ArgumentParser(description='Edge telemetry replay from SQLite cache')
    p.add_argument('--broker', default='localhost', help='MQTT broker host')
    p.add_argument('--port', type=int, default=1883, help='MQTT broker port')
    p.add_argument('--username', default='', help='MQTT username')
    p.add_argument('--password', default='', help='MQTT password')
    p.add_argument('--db', default='edge_cache.db', help='SQLite cache file')
    p.add_argument('--batch', type=int, default=50, help='每批读取条数')
    p.add_argument('--interval', type=float, default=0.05, help='每条发布间隔(秒)')
    p.add_argument('--topic-template', default='factory/{site}/{area}/{line}/{device}/telemetry',
                   help='topic 模板，可用 {site}/{area}/{line}/{device}')
    return p.parse_args()


def build_topic(template, device_id, site='default', area='unassigned', line='line1'):
    # 简单 topic 构建；实际边缘网关应知道设备所属空间层级
    parts = device_id.split('_')
    return template.format(site=site, area=area, line=line, device=device_id)


def make_payload(row):
    return {
        'deviceId': row['device_id'],
        'timestamp': row['ts'],
        'metrics': {row['metric_name']: row['metric_value']},
        'raw': {row['metric_name']: row['raw_value']} if row['raw_value'] is not None else {},
    }


def main():
    args = parse_args()
    client = mqtt.Client(client_id=f'edge_replay_{int(time.time())}')
    if args.username:
        client.username_pw_set(args.username, args.password)
    client.connect(args.broker, args.port, keepalive=60)
    client.loop_start()

    conn = sqlite3.connect(args.db)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    total = 0
    while True:
        rows = cur.execute(
            'SELECT id, device_id, metric_name, metric_value, raw_value, ts FROM telemetry_cache WHERE uploaded=0 ORDER BY ts ASC LIMIT ?',
            (args.batch,)
        ).fetchall()
        if not rows:
            break
        for row in rows:
            payload = make_payload(row)
            topic = build_topic(args.topic_template, row['device_id'])
            client.publish(topic, json.dumps(payload), qos=1)
            cur.execute('UPDATE telemetry_cache SET uploaded=1 WHERE id=?', (row['id'],))
            total += 1
            time.sleep(args.interval)
        conn.commit()
        print(f'[{datetime.now(timezone.utc).isoformat()}] replayed {total} rows so far...')

    conn.commit()
    conn.close()
    client.loop_stop()
    client.disconnect()
    print(f'Replay complete. Total {total} rows uploaded.')


if __name__ == '__main__':
    main()
