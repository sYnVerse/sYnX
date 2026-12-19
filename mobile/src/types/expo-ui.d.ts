import '@expo/ui/jetpack-compose';

declare module '@expo/ui/jetpack-compose' {
  interface ButtonProps {
    /**
     * Target identifier for interactive widget broadcast actions (e.g. "complete:<id>" or "undo:<id>").
     * Use the native `openURL` modifier from `@expo/ui/jetpack-compose/modifiers` for deep links.
     */
    target?: string;
  }
}
