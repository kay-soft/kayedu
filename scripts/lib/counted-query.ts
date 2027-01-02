/**
 * Is this statement a question the code asked, or the connection's own talk?
 *
 * Through Supabase's pooler (`pgbouncer=true`) Prisma puts every read in a
 * transaction of its own and reports `BEGIN`, `DEALLOCATE ALL` and `COMMIT`
 * beside it, and it tests a connection that was idle for 15 seconds with a bare
 * `SELECT 1`. A gate that counts questions counts the questions, so it gives the
 * same number on staging as on a local database.
 */
export const isQuestion = (query: string) => !/^(BEGIN|COMMIT|ROLLBACK|DEALLOCATE ALL|SELECT 1)\s*;?\s*$/i.test(query.trim());
