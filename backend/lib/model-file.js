// ==========================================================================
// 模型文件检查：只读文件头与 JSON 段，不把整个模型读进内存。
// 目的是把"上传成功、访客打不开"的文件挡在绑定之前。
// ==========================================================================
const fs = require('node:fs');
const crypto = require('node:crypto');

const GLB_MAGIC = 0x46546C67; // 'glTF'
const JSON_CHUNK = 0x4E4F534A; // 'JSON'
const MAX_JSON = 64 * 1024 * 1024;

const fail = (code, message) => ({ ok: false, code, message });

async function readGltfJson(file, ext) {
    const handle = await fs.promises.open(file, 'r');
    try {
        const { size } = await handle.stat();
        if (ext !== 'glb') {
            if (size > MAX_JSON) return fail('gltf_too_large', '.gltf 文件过大，请改为导出 .glb');
            const text = (await handle.readFile('utf8')).replace(/^\uFEFF/, '');
            return { ok: true, text };
        }
        const head = Buffer.alloc(20);
        const { bytesRead } = await handle.read(head, 0, 20, 0);
        if (bytesRead < 20 || head.readUInt32LE(0) !== GLB_MAGIC) return fail('invalid_gltf_payload', '这不是有效的 .glb 文件（可能只是改了扩展名），请让设计院重新导出');
        if (head.readUInt32LE(4) !== 2) return fail('unsupported_gltf_version', '只支持 glTF 2.0，请让设计院按 glTF 2.0 重新导出');
        if (head.readUInt32LE(8) > size) return fail('truncated_file', '文件不完整（可能下载或拷贝中断），请重新获取后再上传');
        const length = head.readUInt32LE(12);
        if (head.readUInt32LE(16) !== JSON_CHUNK || length > MAX_JSON || 20 + length > size) return fail('invalid_gltf_payload', '.glb 文件结构损坏，请重新导出');
        const json = Buffer.alloc(length);
        await handle.read(json, 0, length, 20);
        return { ok: true, text: json.toString('utf8') };
    } finally {
        await handle.close();
    }
}

async function inspectModelFile(file, ext) {
    const raw = await readGltfJson(file, ext);
    if (!raw.ok) return raw;
    let gltf;
    try { gltf = JSON.parse(raw.text); } catch { gltf = null; }
    if (!gltf || typeof gltf !== 'object' || !/^2\./.test(String(gltf.asset?.version))) {
        return fail('invalid_gltf_payload', '文件内容不是有效的 glTF 2.0 模型，请重新导出');
    }
    if (!Array.isArray(gltf.meshes) || !gltf.meshes.length) return fail('empty_model', '模型里没有任何三维构件，请检查导出时是否选中了模型');
    const external = [].concat(gltf.buffers || [], gltf.images || []).some((x) => x?.uri && !/^data:/i.test(x.uri));
    if (external) return fail('external_resources', '贴图或几何数据没有内嵌在文件里，请导出为单个 .glb（贴图内嵌）');
    return { ok: true };
}

function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
    });
}

// multer 1.x 按 latin1 解析文件名，中文会变乱码；能还原成 UTF-8 就还原
function decodeFilename(name) {
    const utf8 = Buffer.from(String(name || ''), 'latin1').toString('utf8');
    return (utf8.includes('\uFFFD') ? String(name) : utf8).slice(0, 200);
}

module.exports = { inspectModelFile, sha256File, decodeFilename };
