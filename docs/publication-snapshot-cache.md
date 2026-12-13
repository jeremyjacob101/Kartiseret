# Publication snapshot reads

Apply the publication_snapshot_digests migration before the main web and Python release. Only service_role should have API access. Check grants and compare the summed group sizes against each raw table. Run the normal mandatory cleanup before scraping. No additional job is required.

The first scan for each project and table fills a local cache in ~/.cache/kartiseret. Keep that directory private and persistent on the scraper host. PostgreSQL fingerprints every complete snapshot, including legacy rows. The Python workspace reads changed groups in batches, checks the input revision and counts, then atomically saves the baseline before any staged mutations. Deleted groups disappear. Missing or corrupt caches and changed legacy groups cause a full scan. Interrupted preparation must restart with fresh revisions. Check publication receipts before retrying commits.

Compare fetched and reused counts in the publication logs. Cold runs still read the entire history. Measure TMDB traffic separately. The digest scan consumes database CPU even on a cache hit.

Set KARTISERET_FULL_READ=1 to bypass the cache. For a release rollback restore the previous web deployment and scraper revision together. The additive function is unused by older versions. Do not roll back committed publication data.
