import { Component, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Application from 'expo-application';
import { File, Paths } from 'expo-file-system';
import { ORIGIN } from './config';
import { crashReport, type CrashReport } from './core/appHealth';
import { t } from './core/texts';

// When the app stops with an error, a short report (nothing personal in it) is kept on the phone and sent to our own server at the next
// opening. Errors of the phone's own code (not JavaScript) are shown by Google Play in the Play Console.

const kept = () => new File(Paths.document, 'last-error.json');
const version = `${Application.nativeApplicationVersion ?? '?'} (${Application.nativeBuildVersion ?? '?'})`;
const phone = `${Platform.OS} ${Platform.Version}`;

async function send(report: CrashReport): Promise<boolean> {
  try {
    const r = await fetch(`${ORIGIN}/api/client-errors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report) });
    return r.ok || r.status === 400;
  } catch {
    return false;
  }
}

function keep(report: CrashReport): void {
  try {
    const f = kept();
    if (!f.exists) f.create();
    f.write(JSON.stringify(report));
  } catch {
    /* nothing more can be done */
  }
}

/** Sends the report kept from the last time, if there is one. */
async function sendKept(): Promise<void> {
  try {
    const f = kept();
    if (!f.exists) return;
    const report = JSON.parse(await f.text()) as CrashReport;
    if (await send(report)) f.delete();
  } catch {
    /* unreadable: the next one replaces it */
  }
}

type Handler = (error: unknown, isFatal?: boolean) => void;

/** Called once, before anything is drawn. */
export function watchForErrors(): void {
  const utils = (globalThis as { ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(h: Handler): void } }).ErrorUtils;
  if (utils) {
    const before = utils.getGlobalHandler();
    utils.setGlobalHandler((error, isFatal) => {
      const report = crashReport(error, isFatal === true, version, phone);
      if (isFatal) keep(report);
      else void send(report);
      before(error, isFatal);
    });
  }
  void sendKept();
}

/** A screen that failed to draw: says so and lets the member open it again, instead of closing the app. */
export class SafeScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    const report = crashReport(error, true, version, phone);
    void send(report).then((ok) => ok || keep(report));
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={styles.box}>
        <Text style={styles.text}>{t('went_wrong')}</Text>
        <Pressable onPress={() => this.setState({ failed: false })} style={styles.btn} accessibilityRole="button"><Text style={styles.btnText}>{t('try_again')}</Text></Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  box: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#ffffff' },
  text: { fontSize: 17, color: '#334155', textAlign: 'center', marginBottom: 16 },
  btn: { backgroundColor: '#16349a', paddingHorizontal: 24, paddingVertical: 13, borderRadius: 12 },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 16 },
});
