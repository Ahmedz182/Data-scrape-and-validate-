// Scans run until the website has no new links: these ceilings are only there
// to keep a runaway site from filling the disk, not to cut a normal scan short.
// savedSources limits the on-screen list only; the catalog build reads every page.
// reviewBytes caps the review ZIP download.
export const collectionLimits={defaultPages:100_000,maxPages:100_000,defaultDepth:10,maxDepth:20,maxPortals:10,savedSources:1000,sourceBytes:1_000_000_000,reviewBytes:60_000_000} as const;
