import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {_} from '../i18n.js';
import { USER_AGENT } from '../../core/identity.js';

const TIMEOUT_SECONDS = 20;
const FORECAST_HOURS = 12;

const WMO_KINDS = [
    ['clear', [0]],
    ['mostly-clear', [1]],
    ['partly-cloudy', [2]],
    ['overcast', [3]],
    ['fog', [45, 48]],
    ['drizzle', [51, 53, 55]],
    ['freezing-rain', [56, 57, 66, 67]],
    ['rain', [61, 63]],
    ['heavy-rain', [65, 82]],
    ['showers', [80, 81]],
    ['snow', [71, 73, 77, 85]],
    ['heavy-snow', [75, 86]],
    ['thunderstorm', [95, 96, 99]],
];

const WWO_KINDS = [
    ['clear', [113]],
    ['partly-cloudy', [116]],
    ['overcast', [119, 122]],
    ['fog', [143, 248, 260]],
    ['drizzle', [263, 266]],
    ['showers', [176, 353]],
    ['rain', [293, 296, 299, 302]],
    ['heavy-rain', [305, 308, 356, 359]],
    ['freezing-rain', [185, 281, 284, 311, 314]],
    ['sleet', [182, 317, 320, 350, 362, 365, 374, 377]],
    ['snow', [179, 227, 323, 326, 329, 332, 368]],
    ['heavy-snow', [230, 335, 338, 371]],
    ['thunderstorm', [200, 386, 389, 392, 395]],
];

const _codeMap = table => new Map(
    table.flatMap(([kind, codes]) => codes.map(code => [code, kind])));
const WMO = _codeMap(WMO_KINDS);
const WWO = _codeMap(WWO_KINDS);

const DESCRIPTIONS = {
    'clear': _('Clear'),
    'mostly-clear': _('Mostly Clear'),
    'partly-cloudy': _('Partly Cloudy'),
    'overcast': _('Cloudy'),
    'fog': _('Fog'),
    'drizzle': _('Drizzle'),
    'showers': _('Showers'),
    'rain': _('Rain'),
    'heavy-rain': _('Heavy Rain'),
    'freezing-rain': _('Freezing Rain'),
    'sleet': _('Sleet'),
    'snow': _('Snow'),
    'heavy-snow': _('Heavy Snow'),
    'thunderstorm': _('Thunderstorm'),
};

const ICONS = {
    'clear': ['weather-clear-symbolic', 'weather-clear-night-symbolic'],
    'mostly-clear': ['weather-few-clouds-symbolic', 'weather-few-clouds-night-symbolic'],
    'partly-cloudy': ['weather-few-clouds-symbolic', 'weather-few-clouds-night-symbolic'],
    'overcast': ['weather-overcast-symbolic'],
    'fog': ['weather-fog-symbolic'],
    'drizzle': ['weather-showers-scattered-symbolic'],
    'showers': ['weather-showers-scattered-symbolic'],
    'rain': ['weather-showers-symbolic'],
    'heavy-rain': ['weather-showers-symbolic'],
    'freezing-rain': ['weather-showers-symbolic'],
    'sleet': ['weather-snow-symbolic'],
    'snow': ['weather-snow-symbolic'],
    'heavy-snow': ['weather-snow-symbolic'],
    'thunderstorm': ['weather-storm-symbolic'],
};

export function iconFor(kind, isDay) {
    const [day, night] = ICONS[kind] ?? ICONS.overcast;
    return !isDay && night ? night : day;
}

function _describe(kind, _language) {
    return DESCRIPTIONS[kind] ?? '';
}

export function preferredLanguage() {
    for (const name of GLib.get_language_names()) {
        const code = name.split(/[_.@]/)[0];
        if (/^[a-z]{2,3}$/.test(code))
            return code;
    }
    return 'en';
}

export function newSession() {
    return new Soup.Session({
        user_agent: USER_AGENT,
        timeout: TIMEOUT_SECONDS,
    });
}

function _fetchJson(session, url, cancellable) {
    const message = Soup.Message.new('GET', url);
    if (!message)
        return Promise.reject(new Error(`Invalid URL ${url}`));

    return new Promise((resolve, reject) => {
        session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable,
            (source, result) => {
                try {
                    const bytes = source.send_and_read_finish(result);
                    const status = message.get_status();
                    if (status !== Soup.Status.OK) {
                        throw new Error(
                            `HTTP ${status} from ${message.get_uri().get_host()}`);
                    }
                    resolve(JSON.parse(new TextDecoder().decode(bytes.toArray())));
                } catch (e) {
                    reject(e);
                }
            });
    });
}

function _escape(text) {
    return GLib.Uri.escape_string(text, null, false);
}

function _coordinates(location) {
    return [location.latitude.toFixed(4), location.longitude.toFixed(4)];
}

function _requireNumber(value, what) {
    if (!Number.isFinite(value))
        throw new Error(`The weather service returned no ${what}`);
    return value;
}

async function _fetchOpenMeteo(session, location, unit, language, cancellable) {
    const [latitude, longitude] = _coordinates(location);
    const params = [
        `latitude=${latitude}`,
        `longitude=${longitude}`,
        'current=temperature_2m,weather_code,is_day',
        'hourly=temperature_2m,weather_code,is_day',
        `forecast_hours=${FORECAST_HOURS}`,
        'timezone=auto',
        'timeformat=unixtime',
    ];
    if (unit === 'fahrenheit')
        params.push('temperature_unit=fahrenheit');

    const data = await _fetchJson(session,
        `https://api.open-meteo.com/v1/forecast?${params.join('&')}`, cancellable);
    const current = data.current ?? {};
    const hourly = data.hourly ?? {};
    const kind = WMO.get(current.weather_code) ?? 'overcast';

    return {
        timezone: GLib.TimeZone.new_offset(data.utc_offset_seconds ?? 0),
        locationName: '',
        current: {
            temperature: _requireNumber(current.temperature_2m, 'temperature'),
            kind,
            isDay: current.is_day !== 0,
            description: _describe(kind, language),
        },
        hourly: (hourly.time ?? []).map((unix, i) => ({
            unix,
            temperature: hourly.temperature_2m?.[i],
            kind: WMO.get(hourly.weather_code?.[i]) ?? 'overcast',
            isDay: hourly.is_day?.[i] !== 0,
        })).filter(entry => Number.isFinite(entry.temperature)),
    };
}

function _clockMinutes(text) {
    const match = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(text ?? '');
    if (!match)
        return null;
    const hour = Number(match[1]) % 12 + (match[3].toUpperCase() === 'PM' ? 12 : 0);
    return hour * 60 + Number(match[2]);
}

function _isDay(minutes, astronomy) {
    const sunrise = _clockMinutes(astronomy?.sunrise);
    const sunset = _clockMinutes(astronomy?.sunset);
    if (sunrise === null || sunset === null)
        return true;
    return minutes >= sunrise && minutes < sunset;
}

function _timezone(identifier) {
    return (identifier && GLib.TimeZone.new_identifier(identifier)) ||
        GLib.TimeZone.new_local();
}

// wttr.in's hourly entries (every 3 hours, per day), sorted by time.
function _wttrHourly(data, timezone, fahrenheit) {
    const hourly = [];
    for (const day of data.weather ?? []) {
        const [year, month, date] = (day.date ?? '').split('-').map(Number);
        for (const entry of day.hourly ?? []) {
            const hhmm = Number(entry.time);
            const datetime = GLib.DateTime.new(timezone, year, month, date,
                Math.floor(hhmm / 100), hhmm % 100, 0);
            const temperature = Number(fahrenheit ? entry.tempF : entry.tempC);
            if (!datetime || !Number.isFinite(temperature))
                continue;
            hourly.push({
                unix: datetime.to_unix(),
                temperature,
                kind: WWO.get(Number(entry.weatherCode)) ?? 'overcast',
                isDay: _isDay(Math.floor(hhmm / 100) * 60 + hhmm % 100,
                    day.astronomy?.[0]),
            });
        }
    }
    return hourly.sort((a, b) => a.unix - b.unix);
}

// The service's own text in the user's language, else ours, else its English.
function _wttrDescription(current, kind, language) {
    return current[`lang_${language}`]?.[0]?.value?.trim() ||
        _describe(kind, language) ||
        current.weatherDesc?.[0]?.value?.trim() || '';
}

// The forecast from wttr.in's JSON (format=j1). `now` is the current time.
export function parseWttr(data, timezone, unit, language, now = null) {
    const fahrenheit = unit === 'fahrenheit';
    const hourly = _wttrHourly(data, timezone, fahrenheit);

    const current = data.current_condition?.[0];
    if (!current)
        throw new Error('The weather service returned no current conditions');
    const kind = WWO.get(Number(current.weatherCode)) ?? 'overcast';
    const time = now ?? GLib.DateTime.new_now(timezone);

    return {
        timezone,
        locationName: data.nearest_area?.[0]?.areaName?.[0]?.value ?? '',
        current: {
            temperature: _requireNumber(
                Number(fahrenheit ? current.temp_F : current.temp_C), 'temperature'),
            kind,
            isDay: _isDay(time.get_hour() * 60 + time.get_minute(),
                data.weather?.[0]?.astronomy?.[0]),
            description: _wttrDescription(current, kind, language),
        },
        hourly,
    };
}

async function _fetchWttr(session, location, unit, language, cancellable) {
    const place = _coordinates(location).join(',');
    const data = await _fetchJson(session,
        `https://wttr.in/${place}?format=j1&lang=${_escape(language)}`, cancellable);
    return parseWttr(data, _timezone(location.timezone), unit, language);
}

const PROVIDERS = {
    'open-meteo': _fetchOpenMeteo,
    'wttr': _fetchWttr,
};

export function fetchForecast(session, provider, location, unit, language,
    cancellable = null) {
    const fetch = PROVIDERS[provider] ?? PROVIDERS['open-meteo'];
    return fetch(session, location, unit, language, cancellable);
}

