import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { phoneChats, somethingWaits, tokens } from './phone';

// Messages written without internet also go when the app is closed: the phone wakes this up when there is a network (Android allows it about
// every 15 minutes at most, later when the battery is being saved). It is asked for only while something waits.

const TASK = 'send-waiting-messages';

TaskManager.defineTask(TASK, async () => {
  try {
    if (somethingWaits() && (await tokens.load())) await phoneChats()?.sync.flush();
    if (!somethingWaits()) await BackgroundTask.unregisterTaskAsync(TASK).catch(() => {});
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Called when the app goes to the back: asks the phone to send later when something still waits. */
export async function sendLaterIfNeeded(): Promise<void> {
  try {
    const asked = await TaskManager.isTaskRegisteredAsync(TASK);
    const needed = somethingWaits();
    if (needed && !asked) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
    if (!needed && asked) await BackgroundTask.unregisterTaskAsync(TASK);
  } catch {
    /* this phone does not allow it: the messages go when the app is opened */
  }
}
