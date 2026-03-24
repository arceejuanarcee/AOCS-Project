const { app, BrowserWindow } = require('electron');

app.disableHardwareAcceleration();

function createWindow() {
    const win = new BrowserWindow({
        width: 1400,
        height: 900,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            webSecurity: false
        }
    });

    win.loadFile('./src/index.html');
}

app.whenReady().then(createWindow);