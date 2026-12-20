import { loadSettings, onSettingsChanged, ext, saveSettings } from './settings/storage';
import type { Settings } from './settings/schema';

function showState(s: Settings): void {
  void ext.action.setBadgeText({ text: s.enabled ? '' : 'off' });
  void ext.action.setBadgeBackgroundColor({ color: '#777' });
  void ext.action.setTitle({ title: s.enabled ? 'Vimotion (on)' : 'Vimotion (off)' });
}

ext.commands.onCommand.addListener((command) => {
  if (command !== 'toggle-vimotion') {
    return;
  }

  void loadSettings().then((s) => saveSettings({ enabled: !s.enabled }));
});

ext.runtime.onInstalled.addListener(() => void loadSettings().then(showState));
ext.runtime.onStartup.addListener(() => void loadSettings().then(showState));
onSettingsChanged(showState);
