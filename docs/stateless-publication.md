# Stateless screening publication

Apply the stateless_screening_scope migration before updating the scraper. It drops the previous digest reader. Older clients fall back to ordinary reads. Verify service_role can call publication_screening_scope and anonymous and authenticated clients cannot.

Each selected mapping run loads the manifest under the input revision guard. PostgreSQL flags whole groups for cleaning, possible duplicates or retention. Python also includes the latest attempt per exact source (including failures), legacy rows and unknown IDs. Historical rows that need no work remain in PostgreSQL even if pending. They are absent from both sides of the staged diff. Full reads remain available for maintenance, Coming Soon fuzzy matching and fallback. No files or prior runs are needed.

Keep the candidate keys conservative if changing showtime_key, THEQUE_COLUMNS, _all_theque_key or retention rules. Python still performs exact duplicate comparison, winner selection, count repair and publication. A changed revision, incomplete group or later cleanup cutoff aborts preparation. Reconcile any in-flight receipt before retrying. Set KARTISERET_FULL_READ=1 to bypass selection without changing publication semantics.

Apply direct_screening_scope after stateless_screening_scope. The existing restricted PostgreSQL publisher calls pipeline_internal.screening_scope in a read-only transaction with a 60-second statement deadline. This avoids the shorter REST deadline on historical scans. Only the aggregate results are available to that role. Without a direct connection, use the service role RPC. On an unavailable scope reader, use the complete scan. Check stderr for scoped=True on both screening tables.
