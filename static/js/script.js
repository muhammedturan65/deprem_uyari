/**
 * TÜRKİYE'NİN İLK HALKA AÇIK SİSMİK AKTİVİTE MONİTÖRÜ
 * 
 * @license
 * Copyright (c) 2025 A L Y E N
 * 
 * Bu yazılım özel lisans ile korunmaktadır.
 * TİCARİ kullanım KESİNLİKLE YASAKTIR.
 * 
 * Eğitim ve kişisel kullanım için açık kaynak kod.
 *
 * @author A L Y E N
 * @version 1.0.1
 */
const KOERI_STATION_URL = 'https://eida.koeri.boun.edu.tr/fdsnws/station/1/query?network=KO&level=channel&format=xml';
const KOERI_DATASELECT_URL = 'https://eida.koeri.boun.edu.tr/fdsnws/dataselect/1/query';

let map, stations = [], currentStation = null, currentChannel = null;
let refreshInterval = null;
let availableChannels = [];
let helicorderData = null;
let currentHelicorderDate = null;
let currentHelicorderSampleRate = null;
let hasDataAvailable = false;

// Initialize map
function initMap() {
    map = L.map('map', {
        center: [39.0, 35.0],
        zoom: 6,
        zoomControl: true
    });

    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '© OpenStreetMap contributors © CARTO',
        maxZoom: 19
    }).addTo(map);
}

async function loadStations() {
    try {
        updateStatus('Fetching station data...');
        const response = await fetch(KOERI_STATION_URL);

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const xmlText = await response.text();
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlText, 'text/xml');

        const parserError = xmlDoc.querySelector('parsererror');
        if (parserError) {
            throw new Error('XML parsing error: ' + parserError.textContent);
        }

        const stationElements = xmlDoc.getElementsByTagName('Station');
        stations = [];

        if (stationElements.length === 0) {
            throw new Error('No stations found in response');
        }

        for (let stationEl of stationElements) {
            try {
                const code = stationEl.getAttribute('code');
                const latEl = stationEl.getElementsByTagName('Latitude')[0];
                const lonEl = stationEl.getElementsByTagName('Longitude')[0];
                const elevEl = stationEl.getElementsByTagName('Elevation')[0];
                const siteEl = stationEl.getElementsByTagName('Site')[0];
                const nameEl = siteEl ? siteEl.getElementsByTagName('Name')[0] : null;
                const name = nameEl ? nameEl.textContent : code;

                if (!latEl || !lonEl) {
                    console.warn(`Station ${code} missing coordinates, skipping`);
                    continue;
                }

                const lat = parseFloat(latEl.textContent);
                const lon = parseFloat(lonEl.textContent);
                const elev = parseFloat(elevEl?.textContent || '0');

                const channels = [];
                const channelElements = stationEl.getElementsByTagName('Channel');

                for (let chanEl of channelElements) {
                    const chanCode = chanEl.getAttribute('code');
                    const locCode = chanEl.getAttribute('locationCode') || '';

                    if (chanCode) {
                        channels.push({
                            code: chanCode,
                            locationCode: locCode,
                            fullCode: `${locCode ? locCode + '.' : ''}${chanCode}`
                        });
                    }
                }

                if (!isNaN(lat) && !isNaN(lon) && channels.length > 0) {
                    stations.push({ code, name, lat, lon, elev, channels, network: 'KO' });
                } else if (channels.length === 0) {
                    console.warn(`Station ${code} has no channels, skipping`);
                }
            } catch (err) {
                console.error('Error parsing station:', err);
                continue;
            }
        }

        if (stations.length === 0) {
            throw new Error('No valid stations found');
        }

        updateStatus(`Loaded ${stations.length} stations successfully`);
        plotStations();

        setTimeout(() => {
            document.getElementById('statusBar').style.display = 'none';
        }, 3000);

    } catch (error) {
        console.error('Error loading stations:', error);
        updateStatus('Error loading stations: ' + error.message);
        showError('Failed to load station data. Please check your connection and try again.');
    }
}

function plotStations() {
    stations.forEach(station => {
        const marker = L.circleMarker([station.lat, station.lon], {
            radius: 6,
            fillColor: '#3b82f6',
            color: '#fff',
            weight: 2,
            opacity: 1,
            fillOpacity: 0.8
        }).addTo(map);

        marker.on('click', () => openStation(station));

        // Marker'ı istasyon objesine kaydet (Filtreleme için)
        station.marker = marker;
    });

    populateCityDropdown();
}


function populateCityDropdown() {
    const cities = new Set();

    stations.forEach(st => {
        if (!st.name) return;

        // Kandilli formatı genellikle: "DISTRICT-CITY" veya "VILLAGE, DISTRICT, CITY"
        // Örn: "YAKUPLU, BEYLIKDUZU, ISTANBUL, TURKIYE"
        // Örn: "AYVACIK-CANAKKALE"
        // Ancak bazen düzensiz olabilir. Biz sondan 2. parçayı veya tireyle ayrılmışsa son kısmı hedefleyeceğiz.

        let cityCandidate = null;
        const normalizedName = st.name.toUpperCase();

        if (normalizedName.includes(',')) {
            const parts = normalizedName.split(',');
            // "..., ISTANBUL, TURKIYE" -> Sondan 2. parça
            if (parts.length >= 2) {
                let cityCandidate = parts[parts.length - 2].trim();

                // Eğer "Turkiye" yoksa sonuncuyu almayı dene
                if (parts[parts.length - 1].trim().toUpperCase() !== 'TURKIYE' && parts[parts.length - 1].trim().toUpperCase() !== 'TURKEY') {
                    cityCandidate = parts[parts.length - 1].trim();
                }

                // Temizlik yap (gereksiz boşluklar vs)
                cityCandidate = cityCandidate.replace(/[^a-zA-ZğüşıöçĞÜŞİÖÇ\s]/g, '');

                if (cityCandidate.length > 2) { // Çok kısa ise alma
                    cities.add(cityCandidate.toUpperCase());
                    st.city = cityCandidate.toUpperCase(); // İstasyona şehir bilgisini ekle
                }
            }
        }
    });

    const sortedCities = Array.from(cities).sort();
    const select = document.getElementById('citySelect');

    // Dropdown'ı temizle ama ilk seçeneği (Tümü) koru
    select.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = 'ALL';
    allOpt.textContent = 'Tüm Şehirler';
    select.appendChild(allOpt);

    sortedCities.forEach(city => {
        const opt = document.createElement('option');
        opt.value = city;
        opt.textContent = city;
        select.appendChild(opt);
    });
}

window.filterStationsByCity = function () {
    const selectedCity = document.getElementById('citySelect').value;

    stations.forEach(st => {
        if (!st.marker) return;

        if (selectedCity === 'ALL') {
            map.addLayer(st.marker);
        } else {
            if (st.city === selectedCity) {
                if (!map.hasLayer(st.marker)) {
                    map.addLayer(st.marker);
                }
            } else {
                if (map.hasLayer(st.marker)) {
                    map.removeLayer(st.marker);
                }
            }
        }
    });
};

function openStation(station) {
    currentStation = station;
    availableChannels = station.channels;
    currentChannel = null;

    document.getElementById('sidebar').classList.add('open');

    document.getElementById('stationName').textContent = `${station.code} - ${station.name}`;
    document.getElementById('stationInfo').textContent = `${station.network} • ${station.lat.toFixed(4)}, ${station.lon.toFixed(4)}`;
    document.getElementById('stationCodeDisplay').textContent = `${station.code} - ${station.name}`;
    document.getElementById('networkCode').textContent = station.network;
    document.getElementById('latitude').textContent = station.lat.toFixed(4) + '°';
    document.getElementById('longitude').textContent = station.lon.toFixed(4) + '°';
    document.getElementById('elevation').textContent = station.elev.toFixed(0) + ' m';

    if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
    }

    renderChannelSelector();
}

function renderChannelSelector() {
    const selector = document.getElementById('channelSelector');

    if (availableChannels.length === 0) {
        selector.innerHTML = '<div class="no-channels">No channels available for this station</div>';
        showWarning('This station has no available channels');
        return;
    }

    const channelTypes = new Set(availableChannels.map(c => c.code));

    selector.innerHTML = '';
    let firstChannel = true;

    channelTypes.forEach(type => {
        const btn = document.createElement('button');
        btn.className = 'channel-btn';
        btn.textContent = type;
        btn.onclick = () => selectChannel(type);

        if (firstChannel) {
            btn.classList.add('active');
            currentChannel = type;
            firstChannel = false;
        }

        selector.appendChild(btn);
    });

    if (currentChannel) {
        updateChartTitles();

        if (refreshInterval) {
            clearInterval(refreshInterval);
        }

        loadSeismicData();

        refreshInterval = setInterval(loadSeismicData, 30000);
    }
}

function zoomToStation() {
    if (!currentStation) return;
    map.setView([currentStation.lat, currentStation.lon], 10, {
        animate: true,
        duration: 1
    });
}

function closeSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
    }
}

function selectChannel(channel) {
    currentChannel = channel;
    document.querySelectorAll('.channel-btn').forEach(btn => {
        btn.classList.toggle('active', btn.textContent === channel);
    });

    updateChartTitles();

    clearMessages();
    showInfo(`Loading data for channel: ${channel}`);

    if (refreshInterval) {
        clearInterval(refreshInterval);
    }

    loadSeismicData();

    refreshInterval = setInterval(loadSeismicData, 30000);
}

function updateChartTitles() {
    if (!currentStation || !currentChannel) return;

    const stationInfo = `${currentStation.code} - ${currentStation.name} (${currentChannel})`;
    document.getElementById('waveformTitle').textContent = `Waveform - ${stationInfo}`;
    document.getElementById('spectrogramTitle').textContent = `Spectrogram - ${stationInfo}`;
}

async function loadSeismicData() {
    if (!currentStation || !currentChannel) {
        showError('No station or channel selected');
        return;
    }

    try {
        clearError();

        // KOERI sunucu gecikmesini (Latency) telafi etmek için 60 sn geriden geliyoruz
        const now = new Date();
        const endTime = new Date(now - 60 * 1000);
        const startTime = new Date(endTime - 15 * 60 * 1000);

        const channel = currentStation.channels.find(c => c.code === currentChannel);

        if (!channel) {
            showWarning(`Channel ${currentChannel} not found for station ${currentStation.code}. Available channels: ${currentStation.channels.map(c => c.code).join(', ')}`);
            return;
        }

        const url = `${KOERI_DATASELECT_URL}?network=${currentStation.network}&station=${currentStation.code}&location=${channel.locationCode}&channel=${currentChannel}&starttime=${startTime.toISOString()}&endtime=${endTime.toISOString()}`;

        //console.log('Fetching data from:', url);

        const response = await fetch(url);

        if (response.status === 204) {
            hasDataAvailable = false;
            hideCharts();
            showWarning('No data available for the selected time range (last 15 minutes). The station may be offline or not transmitting data.');

            if (refreshInterval) {
                clearInterval(refreshInterval);
                refreshInterval = null;
            }
            return;
        }

        if (!response.ok) {
            hasDataAvailable = false;
            hideCharts();
            if (response.status === 404) {
                showError('Data endpoint not found. Please check the station configuration.');
            } else if (response.status === 400) {
                showError('Invalid request parameters. The channel may not be available.');
            } else {
                showError(`Server error: ${response.status} - ${response.statusText}`);
            }

            if (refreshInterval) {
                clearInterval(refreshInterval);
                refreshInterval = null;
            }
            return;
        }

        const arrayBuffer = await response.arrayBuffer();

        if (arrayBuffer.byteLength === 0) {
            hasDataAvailable = false;
            hideCharts();
            showWarning('Empty response from server. No data available for this time period.');

            if (refreshInterval) {
                clearInterval(refreshInterval);
                refreshInterval = null;
            }
            return;
        }

        let dataRecords;
        try {
            dataRecords = seisplotjs.miniseed.parseDataRecords(arrayBuffer);
        } catch (parseError) {
            hasDataAvailable = false;
            hideCharts();
            showError('Failed to parse seismic data: ' + parseError.message);
            console.error('Parse error:', parseError);
            return;
        }

        if (!dataRecords || dataRecords.length === 0) {
            hasDataAvailable = false;
            hideCharts();
            showWarning('No valid data records found in the response.');
            return;
        }

        const seismograms = seisplotjs.miniseed.seismogramPerChannel(dataRecords);

        if (!seismograms || seismograms.length === 0) {
            hasDataAvailable = false;
            hideCharts();
            showError('Could not generate seismogram from data records.');
            return;
        }

        const seismogram = seismograms[0];

        let allData = [];
        if (seismogram.segments && seismogram.segments.length > 0) {
            seismogram.segments.forEach(segment => {
                if (segment.y && segment.y.length > 0) {
                    allData = allData.concat(Array.from(segment.y));
                }
            });
        } else if (seismogram.y && seismogram.y.length > 0) {
            allData = Array.from(seismogram.y);
        } else {
            hasDataAvailable = false;
            hideCharts();
            showError('Seismogram contains no data points.');
            return;
        }

        if (allData.length === 0) {
            hasDataAvailable = false;
            hideCharts();
            showWarning('No data points found in seismogram.');
            return;
        }

        const processedSeismogram = {
            y: allData,
            startTime: seismogram.startTime || (seismogram.segments && seismogram.segments[0].startTime),
            endTime: seismogram.endTime || (seismogram.segments && seismogram.segments[seismogram.segments.length - 1].endTime),
            sampleRate: seismogram.sampleRate || (seismogram.segments && seismogram.segments[0].sampleRate)
        };

        hasDataAvailable = true;
        showCharts();

        drawWaveform(processedSeismogram);
        drawSpectrogram(processedSeismogram);

        const updateTime = new Date().toLocaleTimeString('tr-TR');
        document.getElementById('lastUpdate').textContent = updateTime;
        clearMessages();
        showInfo(`Data updated at ${updateTime} (${allData.length} samples)`);

    } catch (error) {
        console.error('Error loading seismic data:', error);
        hasDataAvailable = false;
        hideCharts();

        if (error.name === 'TypeError' && error.message.includes('fetch')) {
            showError('Network error: Unable to connect to KOERI server. Please check your internet connection.');
        } else if (error.message.includes('CORS')) {
            showError('Cross-origin request blocked. The server may not allow browser access.');
        } else {
            showError('Failed to load seismic data: ' + error.message);
        }
    }
}

function showCharts() {
    document.getElementById('waveformContainer').classList.add('visible');
    document.getElementById('spectrogramContainer').classList.add('visible');
}

function hideCharts() {
    document.getElementById('waveformContainer').classList.remove('visible');
    document.getElementById('spectrogramContainer').classList.remove('visible');
}

function drawWaveform(seismogram) {
    const canvas = document.getElementById('waveformCanvas');
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;

    canvas.width = canvas.offsetWidth * dpr;
    canvas.height = canvas.offsetHeight * dpr;
    ctx.scale(dpr, dpr);

    const width = canvas.offsetWidth;
    const height = canvas.offsetHeight;

    ctx.fillStyle = '#0f1729';
    ctx.fillRect(0, 0, width, height);

    const data = seismogram.y;

    const mean = data.reduce((a, b) => a + b, 0) / data.length;
    const centeredData = data.map(d => d - mean);

    const max = Math.max(...centeredData.map(Math.abs));

    if (max === 0 || !isFinite(max)) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('No signal', width / 2, height / 2);
        return;
    }

    const centerY = height / 2;
    const stepX = width / centeredData.length;
    const scale = (height * 0.45) / max;

    ctx.beginPath();
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 1;

    for (let i = 0; i < centeredData.length; i++) {
        const x = i * stepX;
        const y = centerY - (centeredData[i] * scale);

        if (i === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    }

    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px sans-serif';

    if (seismogram.startTime && seismogram.endTime) {
        const startTimeStr = seismogram.startTime.toISOString().substr(11, 8);
        const endTimeStr = seismogram.endTime.toISOString().substr(11, 8);

        ctx.textAlign = 'left';
        ctx.fillText(startTimeStr, 5, height - 5);

        ctx.textAlign = 'right';
        ctx.fillText(endTimeStr, width - 5, height - 5);
    }
}

function drawSpectrogram(seismogram) {
    const canvas = document.getElementById('spectrogramCanvas');
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;

    canvas.width = canvas.offsetWidth * dpr;
    canvas.height = canvas.offsetHeight * dpr;
    ctx.scale(dpr, dpr);

    const width = canvas.offsetWidth;
    const height = canvas.offsetHeight;

    ctx.fillStyle = '#0f1729';
    ctx.fillRect(0, 0, width, height);

    const data = seismogram.y;

    const windowSize = Math.min(512, Math.pow(2, Math.floor(Math.log2(data.length / 4))));
    const overlap = Math.floor(windowSize / 2);
    const numWindows = Math.floor((data.length - windowSize) / (windowSize - overlap));

    if (numWindows <= 0 || windowSize < 16) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Not enough data for spectrogram', width / 2, height / 2);
        return;
    }

    for (let i = 0; i < numWindows; i++) {
        const start = i * (windowSize - overlap);
        const window = data.slice(start, start + windowSize);

        const fftSize = Math.pow(2, Math.ceil(Math.log2(window.length)));
        while (window.length < fftSize) {
            window.push(0);
        }

        const spectrum = fftNonRecursive(window);
        const magnitudes = spectrum.map(c => Math.sqrt(c.re * c.re + c.im * c.im));

        const x = (i / numWindows) * width;
        const barWidth = Math.max(1, width / numWindows);

        for (let j = 0; j < magnitudes.length / 2; j++) {
            const y = height - (j / (magnitudes.length / 2)) * height;
            const intensity = Math.min(1, Math.log(magnitudes[j] + 1) / 8);
            const color = getSpectrogramColor(intensity);

            ctx.fillStyle = color;
            ctx.fillRect(x, y, barWidth + 1, Math.ceil(height / (magnitudes.length / 2)) + 1);
        }
    }
}

function getSpectrogramColor(intensity) {
    intensity = Math.max(0, Math.min(1, intensity));

    let r, g, b;

    if (intensity < 0.13) {

        const t = intensity / 0.13;
        r = Math.floor(0 + t * 20);
        g = Math.floor(0 + t * 10);
        b = Math.floor(5 + t * 35);
    } else if (intensity < 0.25) {

        const t = (intensity - 0.13) / 0.12;
        r = Math.floor(20 + t * 60);
        g = Math.floor(10 + t * 5);
        b = Math.floor(40 + t * 80);
    } else if (intensity < 0.38) {

        const t = (intensity - 0.25) / 0.13;
        r = Math.floor(80 + t * 70);
        g = Math.floor(15 + t * 15);
        b = Math.floor(120 + t * 50);
    } else if (intensity < 0.5) {

        const t = (intensity - 0.38) / 0.12;
        r = Math.floor(150 + t * 55);
        g = Math.floor(30 + t * 15);
        b = Math.floor(170 - t * 80);
    } else if (intensity < 0.63) {

        const t = (intensity - 0.5) / 0.13;
        r = Math.floor(205 + t * 40);
        g = Math.floor(45 + t * 35);
        b = Math.floor(90 - t * 50);
    } else if (intensity < 0.75) {

        const t = (intensity - 0.63) / 0.12;
        r = Math.floor(245 + t * 10);
        g = Math.floor(80 + t * 70);
        b = Math.floor(40 - t * 25);
    } else if (intensity < 0.88) {

        const t = (intensity - 0.75) / 0.13;
        r = Math.floor(255);
        g = Math.floor(150 + t * 70);
        b = Math.floor(15 + t * 35);
    } else {

        const t = (intensity - 0.88) / 0.12;
        r = Math.floor(255);
        g = Math.floor(220 + t * 35);
        b = Math.floor(50 + t * 130);
    }

    return `rgb(${r}, ${g}, ${b})`;
}

function fftNonRecursive(input) {
    const n = input.length;
    if (n === 1) return [{ re: input[0], im: 0 }];

    const output = new Array(n);
    for (let i = 0; i < n; i++) {
        let j = 0;
        let k = i;
        let m = n;
        while (m > 1) {
            m >>= 1;
            j = (j << 1) | (k & 1);
            k >>= 1;
        }
        output[j] = { re: input[i], im: 0 };
    }

    for (let size = 2; size <= n; size *= 2) {
        const halfSize = size / 2;
        const angleStep = -2 * Math.PI / size;

        for (let i = 0; i < n; i += size) {
            for (let j = 0; j < halfSize; j++) {
                const angle = angleStep * j;
                const cos = Math.cos(angle);
                const sin = Math.sin(angle);

                const even = output[i + j];
                const odd = output[i + j + halfSize];

                const tRe = cos * odd.re - sin * odd.im;
                const tIm = cos * odd.im + sin * odd.re;

                output[i + j] = { re: even.re + tRe, im: even.im + tIm };
                output[i + j + halfSize] = { re: even.re - tRe, im: even.im - tIm };
            }
        }
    }

    return output;
}

function showError(message) {
    document.getElementById('errorContainer').innerHTML = `
                <div class="error-message">
                    <span style="font-size: 16px; margin-right: 8px;">⚠️</span>
                    <div>${message}</div>
                </div>
            `;
}

function showWarning(message) {
    const container = document.getElementById('messageContainer');
    container.innerHTML = `
                <div class="warning-message">
                    <span class="warning-icon">⚠️</span>
                    <div>${message}</div>
                </div>
            `;
}

function showInfo(message) {
    const container = document.getElementById('messageContainer');
    container.innerHTML = `
                <div class="info-message">
                    ${message}
                </div>
            `;
}

function clearError() {
    document.getElementById('errorContainer').innerHTML = '';
}

function clearMessages() {
    document.getElementById('messageContainer').innerHTML = '';
}

function updateStatus(message) {
    document.getElementById('statusBar').textContent = message;
}

window.openHelicorder = function () {
    if (!currentStation || !currentChannel) {
        showError('Please select a station and channel first');
        return;
    }

    if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
    }

    document.getElementById('helicorderModal').classList.add('open');

    const today = new Date();
    const dateStr = today.toISOString().split('T')[0];
    document.getElementById('helicorderDate').value = dateStr;
    document.getElementById('helicorderDate').max = dateStr;

    document.getElementById('helicorderTitle').textContent =
        `24-Hour Helicorder - ${currentStation.code} - ${currentStation.name} (${currentChannel})`;

    loadHelicorderData(dateStr);

    document.getElementById('helicorderDate').onchange = (e) => {
        loadHelicorderData(e.target.value);
    };
};

window.closeHelicorder = function () {
    document.getElementById('helicorderModal').classList.remove('open');

    if (currentStation && currentChannel && !refreshInterval) {
        refreshInterval = setInterval(loadSeismicData, 30000);
    }
};

async function loadHelicorderData(dateStr) {
    const plotDiv = document.getElementById('helicorderPlot');
    plotDiv.innerHTML = '<div class="helicorder-loading"><div class="spinner"></div>Loading 24-hour data...</div>';

    try {
        const selectedDate = new Date(dateStr + 'T00:00:00');
        const now = new Date();

        const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const selectDate = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());

        if (selectDate > todayDate) {
            plotDiv.innerHTML = '<div class="error-message" style="margin: 40px;">Cannot select future dates. Please choose today or an earlier date.</div>';
            return;
        }

        const channel = currentStation.channels.find(c => c.code === currentChannel);
        if (!channel) {
            plotDiv.innerHTML = '<div class="error-message" style="margin: 40px;">Channel not found</div>';
            return;
        }

        const startTime = new Date(dateStr + 'T00:00:00.000Z');
        const endTime = new Date(dateStr + 'T23:59:59.999Z');

        const url = `${KOERI_DATASELECT_URL}?network=${currentStation.network}&station=${currentStation.code}&location=${channel.locationCode}&channel=${currentChannel}&starttime=${startTime.toISOString()}&endtime=${endTime.toISOString()}`;

        //console.log('Fetching 24-hour data from:', url);

        const response = await fetch(url);

        if (response.status === 204 || !response.ok) {
            plotDiv.innerHTML = '<div class="error-message" style="margin: 40px;">No data available for this date.</div>';
            return;
        }

        const arrayBuffer = await response.arrayBuffer();
        console.log(`Received ${arrayBuffer.byteLength} bytes`);

        if (arrayBuffer.byteLength === 0) {
            plotDiv.innerHTML = '<div class="error-message" style="margin: 40px;">No data available for this date.</div>';
            return;
        }

        const dataRecords = seisplotjs.miniseed.parseDataRecords(arrayBuffer);
        console.log(`Parsed ${dataRecords.length} data records`);

        const seismograms = seisplotjs.miniseed.seismogramPerChannel(dataRecords);

        if (!seismograms || seismograms.length === 0) {
            plotDiv.innerHTML = '<div class="error-message" style="margin: 40px;">Could not parse data for this date.</div>';
            return;
        }

        const seismogram = seismograms[0];

        let allData = [];
        let startTimeActual = null;

        if (seismogram.segments && seismogram.segments.length > 0) {
            seismogram.segments.forEach(segment => {
                if (segment.y && segment.y.length > 0) {
                    if (!startTimeActual) startTimeActual = segment.startTime;
                    allData = allData.concat(Array.from(segment.y));
                }
            });
        } else if (seismogram.y && seismogram.y.length > 0) {
            allData = Array.from(seismogram.y);
            startTimeActual = seismogram.startTime;
        }

        if (allData.length === 0) {
            plotDiv.innerHTML = '<div class="error-message" style="margin: 40px;">No data points found for this date.</div>';
            return;
        }

        const sampleRate = seismogram.sampleRate || (seismogram.segments && seismogram.segments[0].sampleRate) || 100;

        console.log(`Total samples: ${allData.length}, Sample rate: ${sampleRate} Hz`);

        helicorderData = allData;
        currentHelicorderDate = dateStr;
        currentHelicorderSampleRate = sampleRate;

        plotDiv.innerHTML = '';
        drawHelicorderPlotly(plotDiv, allData, sampleRate, startTimeActual, dateStr);

    } catch (error) {
        console.error('Error loading helicorder:', error);
        plotDiv.innerHTML = `<div class="error-message" style="margin: 40px;">Failed to load helicorder data: ${error.message}</div>`;
    }
}

function drawHelicorderPlotly(container, data, sampleRate, startTime, dateStr) {
    const samplesPerHour = sampleRate * 3600;
    const hoursToShow = 24;

    const userAgent = navigator.userAgent.toLowerCase();
    const isMobileDevice = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(userAgent);
    const hasLowMemory = navigator.deviceMemory && navigator.deviceMemory < 4;
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const isSmallScreen = window.screen.width <= 768 || window.screen.height <= 1024;

    const isMobile = isMobileDevice || hasLowMemory || (isTouchDevice && isSmallScreen);

    let sum = 0;
    for (let i = 0; i < data.length; i++) {
        sum += data[i];
    }
    const mean = sum / data.length;

    const traces = [];

    let titleText, titleFontSize;

    if (isMobile) {
        titleText = `${currentStation.code} - ${currentStation.name} (${currentChannel}) - ${dateStr} UTC - [Downsampled]`;

        const titleLength = titleText.length;
        if (titleLength > 60) {
            titleFontSize = 9;
        } else if (titleLength > 50) {
            titleFontSize = 10;
        } else if (titleLength > 40) {
            titleFontSize = 11;
        } else {
            titleFontSize = 12;
        }
    } else {
        titleText = `${currentStation.code} - ${currentStation.name} (${currentChannel}) - ${dateStr} UTC`;
        titleFontSize = 16;
    }

    // Layout oluştur
    const layout = {
        title: { text: titleText, font: { size: titleFontSize, color: '#60a5fa' } },
        paper_bgcolor: 'rgba(0,0,0,0)', // Şeffaf
        plot_bgcolor: 'rgba(0,0,0,0)',   // Şeffaf
        height: isMobile ? 3600 : 2500,  // Yüksekliği artırdık ki 24 saat sığsın
        margin: { l: 80, r: 20, t: 60, b: 40 },
        showlegend: false,
        grid: { rows: hoursToShow, columns: 1, pattern: 'independent' },
        hovermode: 'closest'
    };

    // Her saat için eksen tanımları
    for (let i = 0; i < hoursToShow; i++) {
        const xaxisKey = i === 0 ? 'xaxis' : `xaxis${i + 1}`;
        const yaxisKey = i === 0 ? 'yaxis' : `yaxis${i + 1}`;

        layout[xaxisKey] = {
            range: [0, 60],
            showgrid: true,
            gridcolor: '#1e293b',
            zeroline: false,
            showticklabels: i === hoursToShow - 1, // Sadece en altta göster
            ticks: '',
            color: '#94a3b8'
        };

        layout[yaxisKey] = {
            showgrid: false,
            zeroline: true,
            zerolinecolor: '#334155',
            autorange: true, // Otomatik ölçeklendirme
            showticklabels: true,
            tickfont: { size: 10, color: '#64748b' },
            title: {
                text: `${String(i).padStart(2, '0')}:00`,
                font: { size: 10, color: '#94a3b8' },
                standoff: 10
            }
        };
    }

    // Traces oluştur
    for (let hour = 0; hour < hoursToShow; hour++) {
        const startIdx = hour * samplesPerHour;
        const endIdx = Math.min(startIdx + samplesPerHour, data.length);

        let hourData = [];
        let timeData = [];

        if (startIdx < data.length) {
            for (let i = startIdx; i < endIdx; i++) {
                // Veri azaltma (Downsampling) - Her 10. veriyi al (Performans için)
                if (i % 10 === 0) {
                    timeData.push((i - startIdx) / sampleRate / 60); // Dakika cinsinden
                    hourData.push(data[i] - mean);
                }
            }
        }

        traces.push({
            x: timeData.length > 0 ? timeData : [0],
            y: timeData.length > 0 ? hourData : [0],
            type: 'scatter', // scattergl bazen sorun çıkarabilir, scatter daha güvenli
            mode: 'lines',
            line: { color: '#3b82f6', width: 1 },
            xaxis: hour === 0 ? 'x' : `x${hour + 1}`,
            yaxis: hour === 0 ? 'y' : `y${hour + 1}`,
            name: `${String(hour).padStart(2, '0')}:00`
        });
    }

    const config = {
        responsive: true,
        displayModeBar: true,
        modeBarButtonsToRemove: ['lasso2d', 'select2d'],
        displaylogo: false
    };

    Plotly.newPlot(container, traces, layout, config);
}

initMap();
loadStations();

document.getElementById('waveformCanvas').addEventListener('click', openHelicorder);

// --- Canlı Durum Polling ---
// Flask backend'den (main.py) STA/LTA ve Alarm durumunu çeker
setInterval(async () => {
    try {
        const response = await fetch('/api/data');
        const data = await response.json();

        // 1. Alarm Durumu
        if (data.alert) {
            const msg = data.alert_bg || "DEPREM ALGILANDI!";
            showError(`⚠️ ALARM: ${msg} (STA/LTA Trigger)`);
            document.body.style.border = "5px solid red";
        } else {
            document.body.style.border = "none";
        }

        // 2. İstasyon Verisi (Seçiliyse)
        if (currentStation && data.stations && data.stations[currentStation.code]) {
            const stData = data.stations[currentStation.code];
            const ratio = stData.ratio || 0;
            const val = stData.value || 0;

            // Ses Motoruna Veri Gönder
            processAudio(val);

            // Info bar güncelleme
            updateStatus(`Live: ${currentStation.code} | Ratio: ${ratio.toFixed(2)} | Amp: ${val.toFixed(0)}`);

            // Eğer sidebar açıksa oraya da yazabiliriz (Opsiyonel)
            const infoEl = document.getElementById('stationInfo');
            if (infoEl) {
                // infoEl.textContent += ` [Live: ${ratio.toFixed(1)}]`; 
            }
        }

    } catch (e) {
        console.error("Backend poll error:", e);
    }
}, 2000); // 2 saniyede bir güncelle

// --- AUDIO SONIFICATION ---
function initAudio() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        gainNode = audioCtx.createGain();
        gainNode.connect(audioCtx.destination);
        gainNode.gain.value = 0; // Başlangıçta sessiz
    }
}

function toggleAudio() {
    if (!audioCtx) initAudio();

    // Ses bağlamını başlat (bazı tarayıcılar için)
    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }

    isAudioEnabled = !isAudioEnabled;
    const btn = document.getElementById('audioBtn');

    if (isAudioEnabled) {
        btn.textContent = "🔊 Sesi Kapat";
        btn.style.backgroundColor = "#dc2626"; // Kırmızı
        updateStatus("Sesli uyarı (Sonifikasyon) aktif.");
    } else {
        btn.textContent = "🔇 Sesi Aç (Sonifikasyon)";
        btn.style.backgroundColor = "#475569"; // Gri
        if (gainNode) gainNode.gain.setTargetAtTime(0, audioCtx.currentTime, 0.1);
        updateStatus("Sesli uyarı kapatıldı.");
    }
}

function processAudio(amplitude) {
    if (!isAudioEnabled || !audioCtx) return;

    // Mutlak genliğe göre ses ayarla
    const absVal = Math.abs(amplitude);

    // Normalizasyon (Tahmini maks genlik: 5000 count)
    // Sinyal arttıkça frekans ve ses artsın
    let normalized = Math.min(absVal / 2000, 1.0);

    // Eşik değerini geçerse sesi belirginleştir
    if (absVal > 200) { // Basit bir eşik (Threshold)

        // Frekans Modülasyonu (Pitch): 100Hz (Bas) -> 800Hz (Tiz)
        const freq = 100 + (normalized * 700);

        // Ses Modülasyonu (Volume)
        const vol = Math.min(normalized, 0.5); // Maks 0.5 volume

        // Osilatör yoksa yarat
        if (!oscillator) {
            oscillator = audioCtx.createOscillator();
            oscillator.type = 'sawtooth'; // Testere dişi dalga (daha pürüzlü ses)
            oscillator.connect(gainNode);
            oscillator.start();
        }

        oscillator.frequency.setTargetAtTime(freq, audioCtx.currentTime, 0.1);
        gainNode.gain.setTargetAtTime(vol, audioCtx.currentTime, 0.1);

    } else {
        // Sessizlik (veya çok düşük arka plan gürültüsü)
        if (gainNode) gainNode.gain.setTargetAtTime(0, audioCtx.currentTime, 0.5);
    }
}