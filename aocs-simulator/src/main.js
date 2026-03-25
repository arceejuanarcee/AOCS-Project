const { app, BrowserWindow, ipcMain } = require('electron');
const axios = require('axios');
const config = require('../config');

function createWindow() {
    const win = new BrowserWindow({
        width: 1600,
        height: 950,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            webSecurity: false
        }
    });

    win.loadFile('./src/index.html');
}

app.whenReady().then(createWindow);

function toUtcParts(date) {
    const pad = n => String(n).padStart(2, '0');
    return {
        y: date.getUTCFullYear(),
        m: pad(date.getUTCMonth() + 1),
        d: pad(date.getUTCDate()),
        hh: pad(date.getUTCHours()),
        mm: pad(date.getUTCMinutes()),
        ss: pad(date.getUTCSeconds())
    };
}

function buildEpochWindow(epochInput) {
    const target = new Date(epochInput);
    if (Number.isNaN(target.getTime())) {
        return null;
    }

    const start = new Date(target.getTime() - 12 * 60 * 60 * 1000);
    const end = new Date(target.getTime() + 12 * 60 * 60 * 1000);

    const s = toUtcParts(start);
    const e = toUtcParts(end);

    return {
        target,
        query: `${s.y}-${s.m}-${s.d}T${s.hh}:${s.mm}:${s.ss}--${e.y}-${e.m}-${e.d}T${e.hh}:${e.mm}:${e.ss}`
    };
}

ipcMain.handle('fetch-ephemeris', async (_, { noradId, epoch }) => {
    try {
        const loginResp = await axios.post(
            'https://www.space-track.org/ajaxauth/login',
            new URLSearchParams({
                identity: config.username,
                password: config.password
            }).toString(),
            {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                maxRedirects: 0,
                validateStatus: status => status >= 200 && status < 400
            }
        );

        const cookies = loginResp.headers['set-cookie'];
        if (!cookies || !cookies.length) {
            return { error: 'Space-Track login failed.' };
        }

        const cookieHeader = cookies.map(c => c.split(';')[0]).join('; ');

        let queryUrl;
        let historical = false;
        let targetDate = null;

        if (epoch && epoch.trim() !== '') {
            const window = buildEpochWindow(epoch.trim());
            if (!window) {
                return { error: 'Invalid epoch. Use YYYY-MM-DD or full UTC datetime like 2024-03-24T12:30:00Z.' };
            }

            historical = true;
            targetDate = window.target;

            queryUrl =
                `https://www.space-track.org/basicspacedata/query/class/gp_history/` +
                `NORAD_CAT_ID/${noradId}/EPOCH/${window.query}/orderby/EPOCH asc/format/json`;
        } else {
            queryUrl =
                `https://www.space-track.org/basicspacedata/query/class/gp/` +
                `NORAD_CAT_ID/${noradId}/orderby/EPOCH desc/limit/1/format/json`;
        }

        const resp = await axios.get(queryUrl, {
            headers: { Cookie: cookieHeader }
        });

        if (!Array.isArray(resp.data) || resp.data.length === 0) {
            return { error: 'No ephemeris found for that NORAD ID / epoch.' };
        }

        let record = resp.data[0];

        if (historical && targetDate) {
            let best = null;
            let bestDiff = Infinity;

            for (const item of resp.data) {
                const itemDate = new Date(item.EPOCH);
                const diff = Math.abs(itemDate.getTime() - targetDate.getTime());
                if (diff < bestDiff) {
                    bestDiff = diff;
                    best = item;
                }
            }

            record = best || record;
        }

        return {
            name: record.OBJECT_NAME || `NORAD ${noradId}`,
            noradId: String(noradId),
            epoch: record.EPOCH,
            omm: record
        };
    } catch (err) {
        return {
            error: err.response?.data?.toString?.() || err.message || 'Unknown Space-Track error.'
        };
    }
});