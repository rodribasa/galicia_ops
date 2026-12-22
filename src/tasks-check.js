/**
 * Authorization/list discovery only: npm run tasks:check
 * Reads GOOGLE_TASKS_CLIENT_ID, GOOGLE_TASKS_CLIENT_SECRET,
 * GOOGLE_TASKS_REFRESH_TOKEN and GOOGLE_TASKS_LIST_NAME from the environment.
 * Does not load .env, access Keychain, authorize interactively or read/write tasks.
 */
import { pathToFileURL } from 'node:url';
import { createTasksSession, TasksApiError } from './googleTasks/client.js';

export async function checkTasks({env = process.env} = {}) {
  await createTasksSession({env});
  return {authenticated:true, listFound:true};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await checkTasks();
    console.log('Google Tasks authentication succeeded; exactly one target list was found.');
  } catch (error) {
    console.error(error instanceof TasksApiError ? `${error.code}: ${error.message}` :
      'API_ERROR: Google Tasks check failed; no credentials or response bodies were printed.');
    process.exitCode = 1;
  }
}
