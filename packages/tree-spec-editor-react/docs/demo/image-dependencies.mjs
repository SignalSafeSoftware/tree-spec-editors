/**
 * Fingerprint the renderer's Yarn resolutions and checksums. Workspace lock
 * entries mix runtime and development dependencies, so use their manifests
 * to select only runtime edges and the peers supplied by the demo.
 */
export function getImageDependencyInputs(lockfile, renderer, core) {
    const descriptors = new Map();
    for (const [selectors, entry] of Object.entries(lockfile)) {
        for (const selector of selectors.split(", ")) descriptors.set(selector, entry);
    }
    const root = descriptors.get(renderer.name + "@workspace:packages/tree-spec-editor-react");
    if (!root) throw new Error("Missing renderer workspace in Yarn lockfile");

    const visited = new Map();
    function visit(entry, manifest, providers) {
        const ranges = { ...providers, ...entry.dependencies };
        const names = new Set([
            ...Object.keys(manifest.dependencies ?? {}),
            ...Object.keys(manifest.peerDependencies ?? {}),
        ]);
        for (const name of names) {
            const range = ranges[name];
            const dependency = descriptors.get(name + "@" + range);
            if (!dependency) {
                if (entry.dependenciesMeta?.[name]?.optional || entry.peerDependenciesMeta?.[name]?.optional) continue;
                throw new Error(`Missing locked image dependency: ${name} from ${entry.resolution}`);
            }
            const { resolution, checksum } = dependency;
            if (visited.has(resolution)) continue;
            visited.set(resolution, { resolution, checksum });
            visit(dependency, name === core.name ? core : dependency, ranges);
        }
    }

    visit(root, renderer, {});
    return [...visited.values()].sort((left, right) => left.resolution.localeCompare(right.resolution));
}
