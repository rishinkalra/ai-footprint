// Called by ViewController once it knows whether the extension is on in Safari.
function show(enabled) {
    document.body.classList.toggle('state-on', enabled === true);
    document.body.classList.toggle('state-off', enabled === false);
}

document.querySelector('button.open-settings').addEventListener('click', () => {
    webkit.messageHandlers.controller.postMessage('open-settings');
});
