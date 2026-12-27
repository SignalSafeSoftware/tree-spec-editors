import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';

const registry = 'https://registry.npmjs.org';
const MiB = 1024 * 1024;
const digest = (bytes, algorithm = 'sha256', encoding = 'hex') =>
    createHash(algorithm).update(bytes).digest(encoding);

function requireMatch(condition, reason) {
    // Never include a captured request or private package contents in errors.
    if (!condition) throw new Error(reason);
}

function exactRecord(record, keys) {
    requireMatch(record && Object.getPrototypeOf(record) === Object.prototype &&
        Reflect.ownKeys(record).length === keys.length &&
        keys.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(record, key) ?? {}, 'value')),
    'Unexpected transfer fields');
}

function bytes(value, max) {
    requireMatch(Buffer.isBuffer(value) && value.buffer instanceof ArrayBuffer &&
        value.length > 0 && value.length <= max, 'Invalid transfer bytes');
    return Buffer.from(value);
}

function tag(version) {
    const parsed = typeof version === 'string' && version.length <= 128 &&
        /^\d+\.\d+\.\d+(?:-(alpha|beta|next|rc)\.\d+)?$/.exec(version);
    requireMatch(parsed && !/(?:^|\.)0\d/.test(version), 'Invalid version');
    return parsed[1] === 'rc' ? 'next' : parsed[1] ?? 'latest';
}

// This only reads the pinned Yarn regular-file subset from a digest-checked
// archive. No filesystem extraction, links, extended headers or prefix paths.
export function metadata(archive) {
    const tar = gunzipSync(archive, {maxOutputLength: 64 * MiB});
    const seen = new Set();
    let pos = 0, manifest, readme;
    while (tar[pos]) {
        const header = tar.subarray(pos, pos + 512);
        const path = header.toString('latin1', 0, 100).split('\0', 1)[0];
        const octal = header.toString('latin1', 124, 136);
        requireMatch(/^package\/(?:[a-zA-Z0-9_@+-][a-zA-Z0-9_.@+-]*\/)*[a-zA-Z0-9_@+-][a-zA-Z0-9_.@+-]*$/.test(path) &&
            !seen.has(path) && /^[0-7]{11} $/.test(octal), 'Unexpected Yarn tar entry');
        seen.add(path);
        // Rebuild every header, including the pinned timestamp, 0644 mode,
        // blank link, prefix, padding and checksum. Reject alternate encodings.
        const expected = Buffer.alloc(512);
        expected.write(path);
        expected.write('000644 \x00000000 \x00000000 \x00' + octal + '03316406010         0', 100);
        expected.write('ustar\x0000', 257);
        expected.write('000000 \x00000000 \x00', 329);
        const checksum = expected.reduce((sum, byte) => sum + byte, 0);
        expected.write(checksum.toString(8).padStart(6, '0') + ' \x00', 148);
        requireMatch(expected.equals(header), 'Invalid Yarn tar header');
        const start = pos + 512;
        const size = Number.parseInt(octal, 8);
        pos = start + Math.ceil(size / 512) * 512;
        requireMatch(pos <= tar.length && !tar.subarray(start + size, pos).some(Boolean), 'Invalid Yarn tar extent');
        if (path === 'package/package.json' || path === 'package/README.md') {
            requireMatch(size > 0 && size <= MiB, 'Invalid metadata length');
            const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(tar.subarray(start, start + size));
            if (path === 'package/README.md') readme = text;
            else {
                try { manifest = JSON.parse(text); }
                catch { throw new Error('Invalid package manifest'); }
                requireMatch(JSON.stringify(manifest, null, 2) === text, 'Ambiguous package manifest');
            }
        }
    }
    requireMatch(tar.length === pos + 1024 && !tar.subarray(pos).some(Boolean) && manifest && readme,
        'Incomplete or ambiguous Yarn archive');
    // Paths are ASCII. Preserve byte order across locales for the sealed file list.
    const files = [...seen].toSorted((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    return {manifest, readme, filesSHA256: digest(JSON.stringify(files))};
}

// Input is a separately authenticated candidate and one final serialized staging POST
// from an isolated transport recorder. This does not grant release authority.
export function verifyTransfer(approved, request) {
    exactRecord(approved, ['name', 'version', 'channel', 'revision', 'archive', 'sha256', 'integrity']);
    exactRecord(request, ['method', 'url', 'body']);
    const {name, version, channel, revision, sha256, integrity} = approved;
    requireMatch(typeof name === 'string' && name.length <= 214 && /^@signalsafe\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) &&
        typeof revision === 'string' && /^[0-9a-f]{40}$/.test(revision) && !/^0+$/.test(revision) &&
        tag(version) === channel, 'Invalid release target');
    requireMatch(request.method === 'POST' && request.url === registry + '/-/stage/package/' + name.replaceAll('/', '%2f'),
        'Unexpected registry destination');
    const archive = bytes(approved.archive, 16 * MiB);
    requireMatch(digest(archive) === sha256 && 'sha512-' + digest(archive, 'sha512', 'base64') === integrity,
        'Unapproved archive digest');
    const {manifest, readme, filesSHA256} = metadata(archive);
    const config = manifest.publishConfig;
    requireMatch(manifest.name === name && manifest.version === version &&
        (manifest.private === undefined || manifest.private === false) &&
        !['_id', 'dist', 'gitHead', '__proto__'].some(key => Object.hasOwn(manifest, key)) &&
        config?.access === 'public' && Object.keys(config).every(key => key === 'access' ||
            (key === 'registry' && config.registry === registry + '/')), 'Unexpected package metadata');

    // Reconstruct the exact Yarn 4.19.0 serialization from trusted bytes. Never
    // parse and normalize the request. Duplicate keys, noncanonical base64,
    // additional attachments, changed manifests and trailing data all differ.
    const body = bytes(request.body, 32 * MiB);
    const filename = name + '-' + version + '.tgz';
    const expected = Buffer.from(JSON.stringify({
        _id: name,
        _attachments: {[filename]: {
            content_type: 'application/octet-stream', data: archive.toString('base64'), length: archive.length,
        }},
        name, access: 'public', 'dist-tags': {[channel]: version},
        versions: {[version]: {
            ...manifest, _id: name + '@' + version, name, version, gitHead: revision,
            // shasum is required wire metadata only. Trust comes from the two
            // approved strong digests and exact bytes, never from SHA-1.
            dist: {shasum: digest(archive, 'sha1'), integrity, tarball: registry + '/' + name + '/-/' + filename},
        }},
        readme,
    }));
    requireMatch(expected.equals(body), 'Serialized Yarn transfer mismatch');
    return Object.freeze({
        decision: 'hold', publish: false, staged: false, sha256, integrity, filesSHA256,
        method: request.method, url: request.url, repository: Object.freeze(manifest.repository),
        bodySHA256: digest(body), bodyLength: body.length,
    });
}
