// Where the phone app lives. The app shows the website inside a web view and only ever opens pages of these hosts in it;
// every other address opens in the phone's own browser or app.
export const ORIGIN = 'https://thegodnationacademy.org';
export const ALLOWED_HOSTS = ['thegodnationacademy.org', 'www.thegodnationacademy.org'];
/** Where the app opens when it starts (the website sends a signed-out visitor on to the sign-in page). */
export const START_PATH = '/member/chats';
/** The website recognises the shell by this name in the browser identity, and by the bridge the app injects. */
export const USER_AGENT_APP_NAME = 'GodNationApp/2.0';
/** The notification channel on Android (the website's notifications are always high priority). */
export const ANDROID_CHANNEL_ID = 'default';
