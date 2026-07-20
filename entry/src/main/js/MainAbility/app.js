import brightness from '@system.brightness';

export default {
    onCreate() {
        // Keep the screen on for the whole app session (released in
        // onDestroy). Guarded: if @system.brightness is unavailable on this
        // device the app must still run normally - and errors inside system
        // callbacks are silent anyway (docs/LITEWEARABLE_NOTES.md #2).
        try {
            brightness.setKeepScreenOn({
                keepScreenOn: true,
                success: () => {},
                fail: () => {}
            });
        } catch (e) {
            // keep-awake unavailable - not fatal
        }
    },
    onDestroy() {
        try {
            brightness.setKeepScreenOn({
                keepScreenOn: false,
                success: () => {},
                fail: () => {}
            });
        } catch (e) {
            // best-effort
        }
    }
};
