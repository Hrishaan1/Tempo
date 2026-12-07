/*  Tempo install prompt — first-run guidance for adding Tempo to the Home
 *  Screen or Dock.
 *
 *  Safari never fires beforeinstallprompt, so iOS and macOS get plain-language
 *  steps. Chromium browsers get a real install button once the browser says the
 *  app is installable. The prompt is shown once, then lives in Settings.
 */
window.TempoInstall = (function () {
  'use strict';

  var DISMISS_KEY = 'tempo.install.dismissed.v1';
  var DISMISS_DAYS = 30;
  var deferredPrompt = null;
  var installedFlag = false;
  var seenThisSession = false;
  var autoTimer = null;
  var autoTries = 0;

  function $(id) { return document.getElementById(id); }
  function ua() { return String(navigator.userAgent || ''); }

  function isIOS() {
    return /iPad|iPhone|iPod/.test(ua()) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function isMac() {
    return /Macintosh/.test(ua()) && !isIOS();
  }

  function isSafari() {
    return /Safari/.test(ua()) &&
      !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|OPiOS|OPR\/|Edg\//.test(ua());
  }

  function platform() {
    if (isIOS()) return isSafari() ? 'ios-safari' : 'ios-other';
    if (isMac() && isSafari()) return 'mac-safari';
    if (/Android/.test(ua())) return 'android';
    if (/Chrome|Chromium|CriOS|Edg\/|EdgiOS|OPR\/|SamsungBrowser/.test(ua())) return 'chromium';
    return 'other';
  }

  function displayModeInstalled() {
    if (!window.matchMedia) return false;
    var modes = ['standalone', 'minimal-ui', 'window-controls-overlay'];
    for (var i = 0; i < modes.length; i++) {
      try {
        if (window.matchMedia('(display-mode: ' + modes[i] + ')').matches) return true;
      } catch (e) {}
    }
    return false;
  }

  function isInstalled() {
    return installedFlag ||
      (window.navigator && window.navigator.standalone === true) ||
      displayModeInstalled();
  }

  function dismissed() {
    var at = 0;
    try { at = Number(localStorage.getItem(DISMISS_KEY) || 0); } catch (e) {}
    return at > 0 && Date.now() - at < DISMISS_DAYS * 86400000;
  }

  function dismiss() {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (e) {}
  }

  function closeSheet() {
    if (window.TempoApp && typeof window.TempoApp.close === 'function') window.TempoApp.close();
  }

  function copyFor(p) {
    if (p === 'ios-safari') {
      return {
        title: 'Add Tempo to your Home Screen',
        eyebrow: 'KEEP TEMPO CLOSE',
        lead: 'Install Tempo so reminders can reach you even when the app is closed.',
        steps: [
          'Tap the <b>Share</b> button in Safari’s toolbar.',
          'Choose <b>Add to Home Screen</b>.',
          'Tap <b>Add</b>, then open Tempo from your Home Screen.'
        ],
        secondary: 'Maybe later'
      };
    }
    if (p === 'ios-other') {
      return {
        title: 'Open Tempo in Safari',
        eyebrow: 'ONE QUICK STEP',
        lead: 'iPhone and iPad only allow Home Screen apps from Safari. Open this page in Safari, then add it to your Home Screen.',
        steps: [
          'Open <b>tempo-scheduler.vercel.app</b> in <b>Safari</b>.',
          'Tap <b>Share → Add to Home Screen</b>.',
          'Open Tempo from your Home Screen to turn on reminders.'
        ],
        secondary: 'Got it'
      };
    }
    if (p === 'mac-safari') {
      return {
        title: 'Add Tempo to your Dock',
        eyebrow: 'KEEP TEMPO CLOSE',
        lead: 'Tempo works best as a Safari web app. Add it to your Dock for a focused, app-like home for your plan.',
        steps: [
          'In Safari, choose <b>File → Add to Dock</b>.',
          'Or click the <b>Share</b> button and choose <b>Add to Dock</b>.',
          'Open Tempo from your Dock. This needs macOS Sonoma or later.'
        ],
        secondary: 'Maybe later'
      };
    }
    if (p === 'chromium' || p === 'android') {
      return {
        title: 'Install Tempo',
        eyebrow: 'KEEP TEMPO CLOSE',
        lead: 'Install Tempo so reminders can reach you even when the app is closed.',
        steps: [
          deferredPrompt ? 'Tap <b>Install Tempo</b> below.' : 'Open your browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.',
          'Confirm the install.',
          'Open Tempo from your Home Screen, Dock, or app list.'
        ],
        secondary: 'Maybe later'
      };
    }
    return {
      title: 'Install Tempo',
      eyebrow: 'KEEP TEMPO CLOSE',
      lead: 'For reminders that arrive when Tempo is closed, install the app from a supported browser.',
      steps: [
        'Open Tempo in <b>Safari</b>, <b>Chrome</b>, or <b>Edge</b>.',
        'Use <b>Add to Home Screen</b> or <b>Install app</b>.',
        'Open Tempo from the installed app.'
      ],
      secondary: 'Got it'
    };
  }

  function updateButton() {
    var button = $('installButton');
    if (!button) return;
    if (isInstalled()) {
      button.hidden = true;
      return;
    }
    button.hidden = false;
    var p = platform();
    var label = (p === 'ios-safari' || p === 'ios-other') ? 'Add to Home Screen'
      : p === 'mac-safari' ? 'Add to Dock'
      : 'Install Tempo';
    button.innerHTML = label + ' <span>→</span>';
  }

  function render() {
    var installed = isInstalled();
    var p = platform();
    var copy = installed ? {
      title: 'Tempo is installed',
      eyebrow: 'YOU’RE ALL SET',
      lead: 'Reminders can now reach you even when Tempo is closed.',
      steps: [],
      secondary: 'Done'
    } : copyFor(p);
    var canPrompt = !installed && !!deferredPrompt && (p === 'chromium' || p === 'android');

    var eyebrow = $('installEyebrow');
    var title = $('installTitle');
    var lead = $('installLead');
    var list = $('installSteps');
    var primary = $('installPrimary');
    var secondary = $('installDismiss');
    var note = $('installNote');

    if (eyebrow) eyebrow.textContent = copy.eyebrow;
    if (title) title.textContent = copy.title;
    if (lead) lead.textContent = copy.lead;
    if (list) {
      list.innerHTML = copy.steps.map(function (step) {
        return '<li><span>' + step + '</span></li>';
      }).join('');
      list.hidden = copy.steps.length === 0;
    }
    if (primary) {
      primary.hidden = !canPrompt;
      primary.textContent = 'Install Tempo';
    }
    if (secondary) {
      secondary.hidden = false;
      secondary.textContent = copy.secondary;
    }
    if (note) note.textContent = '';

    updateButton();
  }

  function cancelAutoPrompt() {
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
  }

  function openSheet(trigger) {
    seenThisSession = true;
    cancelAutoPrompt();
    render();
    if (window.TempoApp && typeof window.TempoApp.show === 'function') {
      window.TempoApp.show('installSheet', trigger || null);
    }
  }

  function autoPrompt() {
    if (seenThisSession || isInstalled() || dismissed()) return;
    var p = platform();
    var eligible = p === 'ios-safari' || p === 'ios-other' || p === 'mac-safari' || !!deferredPrompt;
    if (!eligible) return;
    if (document.querySelector('.sheet.active')) {
      if (autoTries++ < 8) scheduleAutoPrompt(2500);
      return;
    }
    openSheet(null);
    dismiss();
  }

  function scheduleAutoPrompt(delay) {
    if (autoTimer) return;
    autoTimer = setTimeout(function () {
      autoTimer = null;
      autoPrompt();
    }, delay);
  }

  function afterInstallDismissed() {
    dismiss();
    render();
    var note = $('installNote');
    if (note) note.textContent = 'No problem — use your browser menu to install later.';
  }

  function askInstall() {
    if (!deferredPrompt) return;
    var event = deferredPrompt;
    deferredPrompt = null;
    var choice;
    try {
      var shown = event.prompt();
      choice = event.userChoice;
      if (shown && typeof shown.catch === 'function') shown.catch(afterInstallDismissed);
    } catch (e) {
      afterInstallDismissed();
      return;
    }
    if (choice && typeof choice.then === 'function') {
      choice.then(function (result) {
        if (result && result.outcome === 'accepted') {
          installedFlag = true;
          closeSheet();
          if (window.TempoApp && window.TempoApp.toast) window.TempoApp.toast('Tempo installed.');
          updateButton();
          return;
        }
        afterInstallDismissed();
      }).catch(afterInstallDismissed);
    } else {
      render();
    }
  }

  function handleBeforeInstall(event) {
    event.preventDefault();
    deferredPrompt = event;
    updateButton();
    if ($('installSheet') && $('installSheet').classList.contains('active')) render();
    if (!isInstalled() && !dismissed()) scheduleAutoPrompt(1200);
  }

  function handleInstalled() {
    installedFlag = true;
    cancelAutoPrompt();
    closeSheet();
    updateButton();
    if (window.TempoApp && window.TempoApp.toast) window.TempoApp.toast('Tempo installed.');
  }

  function init() {
    var sheet = $('installSheet');
    if (!sheet) return;

    var closeButton = sheet.querySelector('.close');
    if (closeButton) closeButton.onclick = closeSheet;

    var primary = $('installPrimary');
    if (primary) primary.onclick = askInstall;

    var secondary = $('installDismiss');
    if (secondary) {
      secondary.onclick = function () {
        if (!isInstalled()) dismiss();
        closeSheet();
      };
    }

    var installButton = $('installButton');
    if (installButton) {
      installButton.onclick = function () { openSheet(installButton); };
    }

    updateButton();
    if (isInstalled() || dismissed()) return;

    var p = platform();
    if (p === 'ios-safari' || p === 'ios-other' || p === 'mac-safari') {
      scheduleAutoPrompt(1800);
    }
  }

  window.addEventListener('beforeinstallprompt', handleBeforeInstall);
  window.addEventListener('appinstalled', handleInstalled);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    init: init,
    open: openSheet,
    isInstalled: isInstalled,
    platform: platform
  };
})();
