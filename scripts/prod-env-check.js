#!/usr/bin/env node
// ==========================================================================
// 生产环境 .env 预检脚本
// 在 docker compose up 之前运行：node scripts/prod-env-check.js
// 任何未满足的安全项会以非 0 退出码失败。
// ==========================================================================
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const envFileArg = args.find((a) => a.startsWith('--env-file='));
const envFilePath = envFileArg ? envFileArg.split('=')[1] : (args[args.indexOf('--env-file') + 1] || '.env');

const envPath = path.isAbsolute(envFilePath) ? envFilePath : path.resolve(process.cwd(), envFilePath);
if (!fs.existsSync(envPath)) {
    console.error(`[FAIL] 未找到 env 文件：${envPath}`);
    process.exit(1);
}

// 简单解析 .env（不展开变量，不处理多行值）
// process.env 优先级高于 .env 文件，便于 CI/容器注入覆盖
const raw = fs.readFileSync(envPath, 'utf8');
const env = { ...process.env };
for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    // 文件中的值仅在 process.env 未设置时才生效
    if (env[key] === undefined) env[key] = value;
}

const failures = [];
const warns = [];

function requireSet(key, minLen = 1) {
    const val = env[key];
    if (!val || val === '<MUST_SET_IN_PROD>' || val === '<MUST_SET_IN_PROD_OR_EMPTY>') {
        failures.push(`${key} 未设置或仍为占位符`);
        return false;
    }
    if (minLen > 1 && val.length < minLen) {
        failures.push(`${key} 长度不足 ${minLen} 位`);
        return false;
    }
    return true;
}

function warnIfPlaceholder(key) {
    const val = env[key];
    if (val === '<MUST_SET_IN_PROD>' || val === '<MUST_SET_IN_PROD_OR_EMPTY>') {
        warns.push(`${key} 为占位符，若该功能启用需填写`);
    }
}

// 生产环境专属校验
if (env.NODE_ENV === 'production') {
    requireSet('JWT_SECRET', 32);
    requireSet('SEED_PASSWORD', 12);
    requireSet('POSTGRES_PASSWORD', 12);
    requireSet('PGPASSWORD', 12);
    requireSet('MQTT_PASSWORD', 12);
    requireSet('EMQX_DASHBOARD_PASSWORD', 12);

    const cors = env.CORS_ORIGIN;
    if (!cors || cors === '*' || cors === '<MUST_SET_IN_PROD>') {
        failures.push('CORS_ORIGIN 必须设置为具体前端域名（生产禁止 *）');
    }

    if (env.PUBLIC_DEMO_GETS !== '0') {
        if (env.ALLOW_PUBLIC_DEMO_IN_PROD === '1' && env.PUBLIC_DEMO_GETS === '1') {
            warns.push('已启用 ALLOW_PUBLIC_DEMO_IN_PROD=1 + PUBLIC_DEMO_GETS=1（公开只读演示模式；写操作仍需 JWT/RBAC）');
        } else {
            failures.push('PUBLIC_DEMO_GETS 在生产环境必须为 0（公开只读演示需同时设 ALLOW_PUBLIC_DEMO_IN_PROD=1 和 PUBLIC_DEMO_GETS=1）');
        }
    }
    if (env.DEMO_PUBLIC_SLOT_BINDING === '1') {
        failures.push('DEMO_PUBLIC_SLOT_BINDING 在生产环境必须为 0 或未设置');
    }
    if (env.HELMET_CSP !== 'strict') {
        warns.push('HELMET_CSP 建议设置为 strict 以启用 CSP');
    }
} else {
    warns.push(`NODE_ENV=${env.NODE_ENV || '(未设置)'}，当前不是 production 模式，部分安全校验跳过`);
}

// 通用校验（开发/生产均建议）
warnIfPlaceholder('DEVICE_DEMO_PASSWORD');
warnIfPlaceholder('MODEL_UPLOAD_ROOT');

if (warns.length) {
    console.warn('\n[WARN] 建议项：');
    for (const w of warns) console.warn('  - ' + w);
}

if (failures.length) {
    console.error('\n[FAIL] 生产环境校验未通过：');
    for (const f of failures) console.error('  - ' + f);
    console.error('\n请修改 .env 后重试。\n');
    process.exit(1);
}

console.log('[PASS] 生产环境 .env 校验通过。');
