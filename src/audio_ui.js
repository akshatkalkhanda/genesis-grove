export function bind_audio_ui(audio) {
    const $ = id => document.getElementById(id), dialog = $('audio-dialog');
    const refresh = () => {
        $('audio-enabled').checked = audio.settings.enabled;
        for (const key of ['effects', 'ambience']) {
            $(`audio-${key}-volume`).value = String(Math.round(audio.settings[key] * 100));
            $(`audio-${key}-value`).textContent = `${Math.round(audio.settings[key] * 100)}%`;
        }
        $('sound').textContent = audio.settings.enabled ? '♫ Sound on' : '♫ Sound off';
        $('audio-status').textContent = '';
    };
    const start_failed = () => { $('audio-status').textContent = 'Sound could not start. Try enabling it again.'; };
    $('sound').onclick = $('menu-audio').onclick = () => { refresh(); dialog.showModal(); };
    $('audio-enabled').onchange = async event => {
        try {
            await audio.configure({ enabled: event.target.checked }); refresh();
            audio.play('select');
        } catch { start_failed(); }
    };
    for (const key of ['effects', 'ambience']) $(`audio-${key}-volume`).oninput = event => {
        audio.configure({ [key]: Number(event.target.value) / 100 });
        $(`audio-${key}-value`).textContent = `${event.target.value}%`;
        if (key === 'effects') audio.play('ui', { key: 'volume', interval: 120 });
    };
    $('audio-preview').onclick = async () => {
        try {
            if (!audio.settings.enabled) await audio.configure({ enabled: true });
            else await audio.start();
            refresh(); audio.play('coronation');
        } catch { start_failed(); }
    };
    for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => {
        if (audio.settings.enabled) audio.start().catch(() => {});
    }, { capture: true });
    document.addEventListener('visibilitychange', () => audio.suspend(document.hidden));
    document.addEventListener('click', event => {
        const button = event.target.closest('button, summary');
        if (!button || button.disabled || dialog.contains(button) || ['sound', 'menu-audio', 'pause', 'zoom-in', 'zoom-out', 'zoom-reset'].includes(button.id)
            || button.dataset.speed) return;
        audio.play(button.dataset.tool ? 'select' : button.dataset.action?.startsWith('inspect') ? 'inspect' : 'ui');
    });
    document.addEventListener('change', event => {
        if (!dialog.contains(event.target)
            && event.target.matches('select, input[type=checkbox], input[type=radio]')) audio.play('select');
    });
    refresh(); return { refresh };
}
