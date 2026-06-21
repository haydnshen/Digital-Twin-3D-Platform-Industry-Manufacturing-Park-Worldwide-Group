// ==========================================================================
// MOCK API 扩展
// --------------------------------------------------------------------------
// 为工业数字孪生平台补充大量 mock REST 端点，所有数据保存在内存中，
// 不依赖新增数据库表。命名保持通用，避免业务领域特定术语。
// ==========================================================================

const crypto = require('crypto');

const MOCK = {
    assetHealth: [],
    assetHistory: [],
    assetDocuments: [],
    assetValue: [],
    assetRfid: [],
    spareParts: [],
    sparePartTransactions: [],
    alarmRules: [],
    alarmNotifications: [],
    predictiveWarnings: [],
    processPointTags: [],
    trendGroups: [],
    operationTickets: [],
    processBoards: [],
    carbonEmissions: [],
    energyOptimization: [],
    energyBenchmarks: [],
    gasMonitorPoints: [],
    fireFacilities: [],
    emergencyPlans: [],
    personnelPositions: [],
    evacuationRoutes: [],
    pipeSegments: [],
    manholes: [],
    cctvInspections: [],
    videoRecordings: [],
    aiBehaviorEvents: [],
    cameraPresets: [],
    inspectionTasks: [],
    inspectorTracks: [],
    inspectionReports: [],
    preventiveMaintenance: [],
    workorderKpis: [],
    knowledgeArticles: [],
    customDashboards: [],
    correlationAnalyses: [],
    processSimulations: [],
    dataExports: [],
    systemDictionaries: [],
    rolePermissions: [],
    bimMappings: [],
    ssoProviders: [],
    labRecords: [],
    instrumentCalibrations: [],
    regulatoryReports: [],
    dosingStations: [],
    chemicalInventory: [],
    chemicalConsumption: [],
};

const SITE_CODES = ['SITE-EAST-01', 'SITE-SOUTH-02', 'SITE-WEST-03', 'SITE-THAI-04'];
const ASSET_CODES = [
    'PUMP-001', 'PUMP-002', 'COMP-001', 'COMP-002', 'CONV-001', 'SUBSTATION-01',
    'TANK-001', 'MOTOR-001', 'MOTOR-002', 'HVAC-001', 'BOILER-001', 'COOLER-001',
];
const USERS = ['zhangwei', 'lihua', 'wangqiang', 'zhaoMin', 'operatorA', 'engineerB'];

function pick(arr, i) { return arr[i % arr.length]; }
function isoDaysAgo(days) { return new Date(Date.now() - days * 86400000).toISOString(); }
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

function makeItem(prefix, fields) {
    const now = new Date().toISOString();
    return { id: `${prefix}-${crypto.randomUUID()}`, ...fields, createdAt: now, updatedAt: now };
}

function initMockData(genId) {
    const item = (prefix, fields) => {
        const now = new Date().toISOString();
        return { id: genId(prefix), ...fields, createdAt: now, updatedAt: now };
    };

    // 1. Asset enrichment
    for (let i = 0; i < 20; i++) {
        const assetCode = pick(ASSET_CODES, i);
        MOCK.assetHealth.push(item('ah', {
            assetCode,
            score: 70 + ((i * 13) % 31),
            evaluatedAt: isoDaysAgo(i % 30),
            source: i % 2 === 0 ? 'auto-calculation' : 'manual-review',
            notes: `Health evaluation record #${i + 1}`,
        }));
        MOCK.assetHistory.push(item('aev', {
            assetCode,
            eventType: ['START', 'STOP', 'FAULT', 'MAINTENANCE', 'PARAM_CHANGE'][i % 5],
            description: `Running event #${i + 1} for ${assetCode}`,
            occurredAt: isoDaysAgo(i % 14),
            operator: pick(USERS, i),
        }));
        MOCK.assetDocuments.push(item('adoc', {
            assetCode,
            name: `Document ${i + 1}`,
            docType: ['manual', 'drawing', 'certificate', 'report'][i % 4],
            url: `/mock/docs/${assetCode}-${i + 1}.pdf`,
            version: `1.${i % 9}`,
            uploadedBy: pick(USERS, i),
        }));
        MOCK.assetValue.push(item('aval', {
            assetCode,
            bookValue: 100000 - i * 2500,
            residualValue: 60000 - i * 1200,
            currency: 'CNY',
            evaluatedAt: isoDaysAgo(i % 90),
        }));
        MOCK.assetRfid.push(item('arfid', {
            assetCode,
            tagCode: `RFID-${assetCode}-${String(i).padStart(3, '0')}`,
            location: `Zone-${(i % 5) + 1}`,
            lastScannedAt: isoDaysAgo(i % 7),
            status: ['active', 'active', 'active', 'lost'][i % 4],
        }));
    }

    // 2. Spare parts
    for (let i = 0; i < 18; i++) {
        const partId = genId('sp');
        MOCK.spareParts.push({
            id: partId,
            partCode: `PART-${String(i + 1).padStart(4, '0')}`,
            name: `Spare part ${i + 1}`,
            category: ['mechanical', 'electrical', 'pneumatic', 'consumable'][i % 4],
            quantity: 5 + (i * 3) % 50,
            unit: ['pc', 'set', 'kg', 'm'][i % 4],
            reorderLevel: 3 + (i % 8),
            location: `Warehouse-${(i % 3) + 1}-Shelf-${(i % 6) + 1}`,
            status: ['normal', 'normal', 'low-stock', 'obsolete'][i % 4],
            createdAt: isoDaysAgo(60 - i),
            updatedAt: isoDaysAgo(i % 10),
        });
        MOCK.sparePartTransactions.push(item('spt', {
            partId,
            type: ['IN', 'OUT', 'ADJUST'][i % 3],
            quantity: (i % 5) + 1,
            operator: pick(USERS, i),
            note: `Transaction #${i + 1}`,
        }));
    }

    // 3. Alarm enrichment
    for (let i = 0; i < 16; i++) {
        const ruleId = genId('ar');
        MOCK.alarmRules.push({
            id: ruleId,
            name: `Alarm rule ${i + 1}`,
            metricName: ['temperature', 'pressure', 'vibration', 'current'][i % 4],
            condition: ['>', '<', '>=', '<='][i % 4],
            threshold: 80 + (i * 5) % 40,
            level: ['WARN', 'ALARM', 'CRITICAL'][i % 3],
            assetCode: i % 3 === 0 ? null : pick(ASSET_CODES, i),
            enabled: i % 5 !== 0,
            createdAt: isoDaysAgo(90 - i),
            updatedAt: isoDaysAgo(i % 10),
        });
        MOCK.alarmNotifications.push(item('an', {
            ruleId,
            channel: ['email', 'sms', 'app'][i % 3],
            recipient: `user${i + 1}@example.com`,
            status: ['SENT', 'PENDING', 'FAILED'][i % 3],
            sentAt: isoDaysAgo(i % 5),
        }));
        MOCK.predictiveWarnings.push(item('pw', {
            assetCode: pick(ASSET_CODES, i),
            title: `Predictive warning ${i + 1}`,
            confidence: 50 + (i * 11) % 50,
            predictedAt: isoDaysAgo(i % 7),
            recommendation: `Schedule inspection for ${pick(ASSET_CODES, i)}`,
            status: ['OPEN', 'ACKED', 'CLOSED'][i % 3],
        }));
    }

    // 4. Process monitoring
    for (let i = 0; i < 18; i++) {
        const tagCode = `TAG-${String(i + 1).padStart(4, '0')}`;
        MOCK.processPointTags.push({
            id: genId('ppt'),
            tagCode,
            name: `Process tag ${i + 1}`,
            unit: ['C', 'bar', 'm3/h', 'A', '%'][i % 5],
            area: `Area-${(i % 4) + 1}`,
            processSystem: ['assembly', 'compressor', 'cooling', 'heating', 'conveying'][i % 5],
            description: `Generic process point #${i + 1}`,
            createdAt: isoDaysAgo(80 - i),
            updatedAt: isoDaysAgo(i % 10),
        });
        MOCK.trendGroups.push(item('tg', {
            name: `Trend group ${i + 1}`,
            tags: [tagCode, `TAG-${String((i + 2) % 18 + 1).padStart(4, '0')}`],
            description: `Group for process monitoring ${i + 1}`,
            createdBy: pick(USERS, i),
        }));
        MOCK.operationTickets.push(item('ot', {
            ticketCode: `OPT-${String(i + 1).padStart(4, '0')}`,
            title: `Operation ticket ${i + 1}`,
            type: ['startup', 'shutdown', 'switchover', 'calibration'][i % 4],
            status: ['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'][i % 4],
            operator: pick(USERS, i),
            scheduledAt: isoDaysAgo(i % 14),
            completedAt: i % 4 === 2 ? isoDaysAgo(i % 7) : null,
        }));
        MOCK.processBoards.push(item('pb', {
            boardCode: `BOARD-${String(i + 1).padStart(4, '0')}`,
            name: `Process board ${i + 1}`,
            layout: 'grid-2x2',
            widgets: [{ type: 'chart', metric: 'temperature' }, { type: 'kpi', metric: 'efficiency' }],
        }));
    }

    // 5. Energy & carbon
    for (let i = 0; i < 15; i++) {
        MOCK.carbonEmissions.push(item('ce', {
            siteCode: pick(SITE_CODES, i),
            scope: [1, 2, 3][i % 3],
            source: ['electricity', 'gas', 'diesel', 'process'][i % 4],
            valueKg: 1000 + i * 450,
            period: `2026-${String((i % 12) + 1).padStart(2, '0')}`,
        }));
        MOCK.energyOptimization.push(item('eo', {
            siteCode: pick(SITE_CODES, i),
            title: `Optimization proposal ${i + 1}`,
            area: ['compressor', 'cooling', 'lighting', 'process-heat'][i % 4],
            potentialSavingKwh: 5000 + i * 1200,
            status: ['DRAFT', 'APPROVED', 'IMPLEMENTED', 'REJECTED'][i % 4],
            paybackMonths: 6 + (i % 18),
        }));
        MOCK.energyBenchmarks.push(item('eb', {
            siteCode: pick(SITE_CODES, i),
            metric: ['kWh/unit', 'kWh/m2', 'kWh/ton'][i % 3],
            benchmarkValue: 0.8 + (i % 10) * 0.05,
            actualValue: 0.7 + (i % 12) * 0.06,
            unit: ['kWh/unit', 'kWh/m2', 'kWh/ton'][i % 3],
            period: `2026-Q${(i % 4) + 1}`,
        }));
    }

    // 6. Safety & emergency
    for (let i = 0; i < 16; i++) {
        MOCK.gasMonitorPoints.push(item('gmp', {
            siteCode: pick(SITE_CODES, i),
            pointCode: `GAS-${String(i + 1).padStart(4, '0')}`,
            gasType: ['CO', 'H2S', 'O2', 'LEL', 'NH3'][i % 5],
            location: `Building-${(i % 4) + 1}-Floor-${(i % 3) + 1}`,
            currentValue: (i * 0.7) % 50,
            unit: ['ppm', '%', '%LEL'][i % 3],
            status: ['normal', 'normal', 'warning', 'alarm'][i % 4],
            threshold: 20 + (i % 30),
        }));
        MOCK.fireFacilities.push(item('ff', {
            siteCode: pick(SITE_CODES, i),
            facilityCode: `FIRE-${String(i + 1).padStart(4, '0')}`,
            type: ['extinguisher', 'hydrant', 'sprinkler', 'detector'][i % 4],
            location: `Zone-${(i % 6) + 1}`,
            lastInspectedAt: isoDaysAgo(i % 30),
            status: ['active', 'active', 'expired', 'under-repair'][i % 4],
        }));
        MOCK.emergencyPlans.push(item('ep', {
            siteCode: pick(SITE_CODES, i),
            planCode: `EMP-${String(i + 1).padStart(4, '0')}`,
            name: `Emergency plan ${i + 1}`,
            type: ['fire', 'chemical', 'evacuation', 'power-outage'][i % 4],
            drillsCount: 1 + (i % 5),
            lastDrillAt: isoDaysAgo(60 + i % 90),
            status: ['active', 'draft', 'under-review'][i % 3],
        }));
        MOCK.personnelPositions.push(item('pp', {
            siteCode: pick(SITE_CODES, i),
            badgeCode: `B-${String(i + 1).padStart(4, '0')}`,
            name: `Person ${i + 1}`,
            department: ['production', 'maintenance', 'safety', 'warehouse'][i % 4],
            location: `Zone-${(i % 6) + 1}`,
            updatedAt: isoDaysAgo(i % 2),
        }));
        MOCK.evacuationRoutes.push(item('er', {
            siteCode: pick(SITE_CODES, i),
            routeCode: `EVR-${String(i + 1).padStart(4, '0')}`,
            name: `Evacuation route ${i + 1}`,
            fromZone: `Zone-${(i % 6) + 1}`,
            toZone: 'Assembly-A',
            distanceM: 50 + (i * 15) % 200,
            status: ['active', 'blocked', 'under-maintenance'][i % 3],
        }));
    }

    // 7. Underground networks
    for (let i = 0; i < 16; i++) {
        const fromNode = `MH-${String(i + 1).padStart(3, '0')}`;
        const toNode = `MH-${String(i + 2).padStart(3, '0')}`;
        MOCK.pipeSegments.push(item('ps', {
            siteCode: pick(SITE_CODES, i),
            segmentCode: `SEG-${String(i + 1).padStart(4, '0')}`,
            material: ['steel', 'PE', 'FRP', 'concrete'][i % 4],
            diameterMm: 100 + (i * 50) % 400,
            lengthM: 20 + (i * 10) % 200,
            fromNode,
            toNode,
            status: ['normal', 'normal', 'corroded', 'under-repair'][i % 4],
        }));
        MOCK.manholes.push(item('mh', {
            siteCode: pick(SITE_CODES, i),
            manholeCode: fromNode,
            location: `Road-${(i % 4) + 1}`,
            depthM: 1.5 + (i % 20) * 0.1,
            coverStatus: ['intact', 'damaged', 'open'][i % 3],
            lastCleanedAt: isoDaysAgo(i % 90),
        }));
        MOCK.cctvInspections.push(item('cctv', {
            siteCode: pick(SITE_CODES, i),
            inspectionCode: `CCTV-${String(i + 1).padStart(4, '0')}`,
            segmentCode: `SEG-${String(i + 1).padStart(4, '0')}`,
            date: isoDaysAgo(i % 60),
            findings: ['clean', 'minor-deposit', 'crack', 'root-intrusion'][i % 4],
            videoUrl: `/mock/cctv/${i + 1}.mp4`,
            status: ['DONE', 'PENDING_REVIEW'][i % 2],
        }));
    }

    // 8. Video & AI
    for (let i = 0; i < 18; i++) {
        const cameraCode = `CAM-${String((i % 6) + 1).padStart(3, '0')}`;
        MOCK.videoRecordings.push(item('vr', {
            cameraCode,
            startAt: isoDaysAgo(i % 7),
            durationSec: 60 + (i * 30) % 600,
            fileUrl: `/mock/video/${cameraCode}-${i + 1}.mp4`,
            sizeMb: 10 + (i * 5) % 200,
            eventType: ['scheduled', 'motion', 'manual'][i % 3],
        }));
        MOCK.aiBehaviorEvents.push(item('aibe', {
            cameraCode,
            eventType: ['helmet', 'vest', 'restricted-zone', 'fall', 'smoke'][i % 5],
            confidence: 70 + (i * 7) % 30,
            snapshotUrl: `/mock/snap/${cameraCode}-${i + 1}.jpg`,
            detectedAt: isoDaysAgo(i % 5),
            status: ['OPEN', 'ACKED', 'CLOSED'][i % 3],
        }));
        MOCK.cameraPresets.push(item('cp', {
            cameraCode,
            presetName: `Preset ${i + 1}`,
            pan: (i * 15) % 360,
            tilt: (i * 10) % 90,
            zoom: 1 + (i % 5),
        }));
    }

    // 9. Inspection
    for (let i = 0; i < 18; i++) {
        const taskId = genId('it');
        MOCK.inspectionTasks.push({
            id: taskId,
            taskCode: `IT-${String(i + 1).padStart(4, '0')}`,
            title: `Inspection task ${i + 1}`,
            assetCode: pick(ASSET_CODES, i),
            status: ['PLANNED', 'IN_PROGRESS', 'DONE', 'OVERDUE'][i % 4],
            assignedTo: pick(USERS, i),
            dueAt: isoDaysAgo(i % 14),
            createdAt: isoDaysAgo(30 - i),
            updatedAt: isoDaysAgo(i % 5),
        });
        MOCK.inspectorTracks.push(item('itrk', {
            inspectorName: pick(USERS, i),
            routeCode: `ROUTE-${String(i + 1).padStart(4, '0')}`,
            startedAt: isoDaysAgo(i % 7),
            finishedAt: i % 4 === 2 ? isoDaysAgo(i % 5) : null,
            pointsCount: 5 + (i % 10),
        }));
        MOCK.inspectionReports.push(item('irpt', {
            taskId,
            reportCode: `IRPT-${String(i + 1).padStart(4, '0')}`,
            summary: `Summary for inspection task ${i + 1}`,
            score: 70 + (i * 7) % 30,
            generatedAt: isoDaysAgo(i % 7),
        }));
    }

    // 10. Workorders
    for (let i = 0; i < 16; i++) {
        MOCK.preventiveMaintenance.push(item('pm', {
            siteCode: pick(SITE_CODES, i),
            planCode: `PM-${String(i + 1).padStart(4, '0')}`,
            title: `Preventive plan ${i + 1}`,
            assetCode: pick(ASSET_CODES, i),
            frequency: ['daily', 'weekly', 'monthly', 'quarterly'][i % 4],
            nextDueAt: isoDaysAgo(-(i % 30)),
            status: ['active', 'paused', 'completed'][i % 3],
        }));
        MOCK.workorderKpis.push(item('wkpi', {
            siteCode: pick(SITE_CODES, i),
            kpiName: ['completion-rate', 'mttr', 'backlog-count', 'cost'][i % 4],
            period: `2026-${String((i % 12) + 1).padStart(2, '0')}`,
            target: 80 + (i % 20),
            actual: 75 + (i % 25),
            unit: ['%', 'h', 'count', 'kCNY'][i % 4],
        }));
        MOCK.knowledgeArticles.push(item('ka', {
            articleCode: `KA-${String(i + 1).padStart(4, '0')}`,
            title: `Knowledge article ${i + 1}`,
            category: ['maintenance', 'safety', 'operation', 'troubleshooting'][i % 4],
            tags: ['best-practice', 'checklist'],
            viewCount: 100 + i * 10,
        }));
    }

    // 11. Analytics
    for (let i = 0; i < 14; i++) {
        MOCK.customDashboards.push(item('cdb', {
            name: `Dashboard ${i + 1}`,
            layout: ['grid', 'free'][i % 2],
            widgets: [{ type: 'line', metric: 'energy' }, { type: 'bar', metric: 'alarms' }],
            owner: pick(USERS, i),
        }));
        MOCK.correlationAnalyses.push(item('ca', {
            name: `Correlation ${i + 1}`,
            xMetric: ['temperature', 'load', 'pressure'][i % 3],
            yMetric: ['energy', 'vibration', 'failure'][i % 3],
            correlation: Number((-0.9 + (i * 0.13) % 1.8).toFixed(3)),
            status: ['RUNNING', 'COMPLETED', 'FAILED'][i % 3],
        }));
        MOCK.processSimulations.push(item('psim', {
            name: `Simulation ${i + 1}`,
            modelUrl: `/mock/sim/model-${i + 1}.json`,
            parameters: { inputFlow: 100 + i, temp: 50 + i },
            status: ['DRAFT', 'RUNNING', 'DONE'][i % 3],
        }));
        MOCK.dataExports.push(item('de', {
            name: `Export job ${i + 1}`,
            format: ['csv', 'xlsx', 'json'][i % 3],
            status: ['PENDING', 'RUNNING', 'DONE', 'FAILED'][i % 4],
            fileUrl: `/mock/exports/export-${i + 1}.csv`,
            requestedAt: isoDaysAgo(i % 7),
        }));
    }

    // 12. System admin
    const ROLES = ['SUPER_ADMIN', 'ADMIN', 'OPERATOR', 'VIEWER'];
    for (let i = 0; i < 20; i++) {
        MOCK.systemDictionaries.push(item('sd', {
            dictType: ['asset-type', 'alarm-level', 'workorder-status', 'unit'][i % 4],
            code: `CODE-${String(i + 1).padStart(3, '0')}`,
            label: `Label ${i + 1}`,
            sortOrder: i,
            enabled: i % 7 !== 0,
        }));
        MOCK.rolePermissions.push(item('rp', {
            role: pick(ROLES, i),
            resource: ['assets', 'points', 'workorders', 'users', 'alarms'][i % 5],
            action: ['read', 'write', 'delete'][i % 3],
            granted: i % 3 !== 0,
        }));
        MOCK.bimMappings.push(item('bim', {
            assetCode: pick(ASSET_CODES, i % ASSET_CODES.length),
            bimGuid: `GUID-${crypto.randomUUID()}`,
            modelRef: `/models/building-${(i % 3) + 1}.glb`,
            mappedAt: isoDaysAgo(i % 30),
        }));
        MOCK.ssoProviders.push(item('sso', {
            provider: ['azure-ad', 'oidc', 'saml', 'ldap'][i % 4],
            clientId: `client-${i + 1}`,
            enabled: i % 3 !== 0,
        }));
    }

    // 13. Lab / quality
    for (let i = 0; i < 16; i++) {
        MOCK.labRecords.push(item('lr', {
            siteCode: pick(SITE_CODES, i),
            sampleCode: `SMP-${String(i + 1).padStart(4, '0')}`,
            parameter: ['ph', 'conductivity', 'hardness', 'solids'][i % 4],
            result: Number((6 + (i * 0.3) % 4).toFixed(2)),
            unit: ['', 'us/cm', 'mg/l', 'mg/l'][i % 4],
            testedAt: isoDaysAgo(i % 10),
            status: ['PASS', 'FAIL', 'PENDING'][i % 3],
        }));
        MOCK.instrumentCalibrations.push(item('ic', {
            siteCode: pick(SITE_CODES, i),
            instrumentCode: `INST-${String(i + 1).padStart(4, '0')}`,
            name: `Instrument ${i + 1}`,
            lastCalibratedAt: isoDaysAgo(i % 60),
            nextDueAt: isoDaysAgo(-(i % 60)),
            status: ['ok', 'due-soon', 'overdue'][i % 3],
        }));
        MOCK.regulatoryReports.push(item('rr', {
            siteCode: pick(SITE_CODES, i),
            reportCode: `RR-${String(i + 1).padStart(4, '0')}`,
            type: ['emission', 'energy', 'safety', 'waste'][i % 4],
            period: `2026-${String((i % 12) + 1).padStart(2, '0')}`,
            submittedAt: isoDaysAgo(i % 20),
            status: ['SUBMITTED', 'DRAFT', 'APPROVED'][i % 3],
        }));
    }

    // 14. Dosing / chemical
    for (let i = 0; i < 16; i++) {
        const chemical = ['coagulant', 'anti-scalant', 'ph-adjust', 'disinfectant'][i % 4];
        MOCK.dosingStations.push(item('ds', {
            siteCode: pick(SITE_CODES, i),
            stationCode: `DS-${String(i + 1).padStart(4, '0')}`,
            name: `Dosing station ${i + 1}`,
            chemical,
            setpoint: 10 + (i * 2) % 50,
            unit: ['l/h', 'mg/l', 'kg/h'][i % 3],
            status: ['running', 'stopped', 'alarm'][i % 3],
        }));
        MOCK.chemicalInventory.push(item('ci', {
            siteCode: pick(SITE_CODES, i),
            chemicalCode: `CHEM-${String(i + 1).padStart(4, '0')}`,
            name: `${chemical}-${i + 1}`,
            currentStock: 100 + (i * 10) % 500,
            unit: ['l', 'kg', 'ton'][i % 3],
            storageLocation: `Chemical-store-${(i % 3) + 1}`,
            msdsUrl: `/mock/msds/${i + 1}.pdf`,
        }));
        MOCK.chemicalConsumption.push(item('cc', {
            siteCode: pick(SITE_CODES, i),
            chemicalCode: `CHEM-${String(i + 1).padStart(4, '0')}`,
            stationCode: `DS-${String(i + 1).padStart(4, '0')}`,
            consumedQty: 5 + (i * 3) % 50,
            unit: ['l', 'kg', 'ton'][i % 3],
            recordedAt: isoDaysAgo(i % 7),
        }));
    }
}

function registerMockApi(app, helpers) {
    const { wrap, getPagination, badRequest, validateString, genId, SAFE_ID_RE } = helpers;

    const now = () => new Date().toISOString();

    function mockList(store, req, { filterKey = null, sort = null } = {}) {
        let items = [...store];
        if (filterKey && req.params[filterKey]) {
            items = items.filter((x) => x[filterKey] === req.params[filterKey]);
        }
        for (const key of Object.keys(req.query)) {
            if (key === 'limit' || key === 'offset') continue;
            const val = String(req.query[key] || '').toLowerCase();
            if (!val) continue;
            items = items.filter((x) => String(x[key] ?? '').toLowerCase().includes(val));
        }
        if (sort) items.sort(sort);
        else items.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
        return { items: items.slice(offset, offset + limit), total: items.length, limit, offset };
    }

    function mockGetById(store, id) {
        return store.find((x) => x.id === id);
    }

    function mockCreate(store, prefix, body) {
        const item = { id: genId(prefix), ...body, createdAt: now(), updatedAt: now() };
        store.unshift(item);
        return item;
    }

    function mockUpdate(store, id, body) {
        const idx = store.findIndex((x) => x.id === id);
        if (idx < 0) return null;
        store[idx] = { ...store[idx], ...body, updatedAt: now() };
        return store[idx];
    }

    function mockDelete(store, id) {
        const idx = store.findIndex((x) => x.id === id);
        if (idx < 0) return null;
        const [item] = store.splice(idx, 1);
        return item;
    }

    function crud(basePath, store, prefix, { filterKey = null, createFilter = null } = {}) {
        app.get(basePath, wrap(async (req, res) => res.json(mockList(store, req, { filterKey }))));
        app.get(`${basePath}/:id`, wrap(async (req, res) => {
            const item = mockGetById(store, req.params.id);
            if (!item) return res.status(404).json({ error: 'not_found' });
            res.json(item);
        }));
        app.post(basePath, wrap(async (req, res) => {
            const body = { ...(req.body || {}) };
            if (createFilter) createFilter(req, body);
            res.status(201).json(mockCreate(store, prefix, body));
        }));
        app.patch(`${basePath}/:id`, wrap(async (req, res) => {
            const item = mockUpdate(store, req.params.id, req.body || {});
            if (!item) return res.status(404).json({ error: 'not_found' });
            res.json(item);
        }));
        app.delete(`${basePath}/:id`, wrap(async (req, res) => {
            const item = mockDelete(store, req.params.id);
            if (!item) return res.status(404).json({ error: 'not_found' });
            res.json({ ok: true, deleted: item });
        }));
    }

    // 1. Asset enrichment
    function assetSubresource(pathSuffix, store, prefix) {
        const base = `/api/assets/:assetCode/${pathSuffix}`;
        app.get(base, wrap(async (req, res) => res.json(mockList(store, req, { filterKey: 'assetCode' }))));
        app.get(`${base}/:id`, wrap(async (req, res) => {
            const item = mockGetById(store, req.params.id);
            if (!item || item.assetCode !== req.params.assetCode) return res.status(404).json({ error: 'not_found' });
            res.json(item);
        }));
        app.post(base, wrap(async (req, res) => {
            const body = { assetCode: req.params.assetCode, ...(req.body || {}) };
            res.status(201).json(mockCreate(store, prefix, body));
        }));
        app.patch(`${base}/:id`, wrap(async (req, res) => {
            const item = mockUpdate(store, req.params.id, req.body || {});
            if (!item || item.assetCode !== req.params.assetCode) return res.status(404).json({ error: 'not_found' });
            res.json(item);
        }));
        app.delete(`${base}/:id`, wrap(async (req, res) => {
            const item = mockDelete(store, req.params.id);
            if (!item || item.assetCode !== req.params.assetCode) return res.status(404).json({ error: 'not_found' });
            res.json({ ok: true, deleted: item });
        }));
    }

    assetSubresource('health', MOCK.assetHealth, 'ah');
    assetSubresource('history', MOCK.assetHistory, 'aev');
    assetSubresource('documents', MOCK.assetDocuments, 'adoc');
    assetSubresource('value', MOCK.assetValue, 'aval');
    assetSubresource('rfid', MOCK.assetRfid, 'arfid');

    // 2. Spare parts
    crud('/api/spare-parts', MOCK.spareParts, 'sp');
    app.get('/api/spare-parts/:id/transactions', wrap(async (req, res) => {
        const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
        if (err) return badRequest(res, err);
        const items = MOCK.sparePartTransactions.filter((x) => x.partId === req.params.id);
        const { limit, offset } = getPagination(req, { defaultLimit: 20, maxLimit: 200 });
        res.json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
    }));
    app.post('/api/spare-parts/:id/transactions', wrap(async (req, res) => {
        const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
        if (err) return badRequest(res, err);
        const body = { partId: req.params.id, ...(req.body || {}) };
        res.status(201).json(mockCreate(MOCK.sparePartTransactions, 'spt', body));
    }));

    // 3. Alarm enrichment
    crud('/api/alarm-rules', MOCK.alarmRules, 'ar');
    app.post('/api/alarm-rules/:id/test', wrap(async (req, res) => {
        const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
        if (err) return badRequest(res, err);
        const rule = mockGetById(MOCK.alarmRules, req.params.id);
        if (!rule) return res.status(404).json({ error: 'not_found' });
        res.json({
            ruleId: rule.id,
            testValue: req.body?.testValue ?? rule.threshold,
            triggered: (req.body?.testValue ?? rule.threshold) >= rule.threshold,
            evaluatedAt: now(),
            message: 'Mock rule evaluation completed',
        });
    }));
    crud('/api/alarm-notifications', MOCK.alarmNotifications, 'an');
    crud('/api/predictive-warnings', MOCK.predictiveWarnings, 'pw');

    // 4. Process monitoring
    crud('/api/process-point-tags', MOCK.processPointTags, 'ppt');
    crud('/api/trend-groups', MOCK.trendGroups, 'tg');
    crud('/api/operation-tickets', MOCK.operationTickets, 'ot');
    crud('/api/process-boards', MOCK.processBoards, 'pb');

    // 5. Energy & carbon
    crud('/api/carbon-emissions', MOCK.carbonEmissions, 'ce');
    crud('/api/energy-optimization', MOCK.energyOptimization, 'eo');
    crud('/api/energy-benchmarks', MOCK.energyBenchmarks, 'eb');

    // 6. Safety & emergency
    crud('/api/gas-monitor-points', MOCK.gasMonitorPoints, 'gmp');
    crud('/api/fire-facilities', MOCK.fireFacilities, 'ff');
    crud('/api/emergency-plans', MOCK.emergencyPlans, 'ep');
    crud('/api/personnel-positions', MOCK.personnelPositions, 'pp');
    crud('/api/evacuation-routes', MOCK.evacuationRoutes, 'er');

    // 7. Underground networks
    crud('/api/pipe-segments', MOCK.pipeSegments, 'ps');
    crud('/api/manholes', MOCK.manholes, 'mh');
    crud('/api/cctv-inspections', MOCK.cctvInspections, 'cctv');

    // 8. Video & AI
    crud('/api/video-recordings', MOCK.videoRecordings, 'vr');
    crud('/api/ai-behavior-events', MOCK.aiBehaviorEvents, 'aibe');
    crud('/api/camera-presets', MOCK.cameraPresets, 'cp');
    app.post('/api/cameras/:id/ptz', wrap(async (req, res) => {
        const err = validateString(req.params.id, { required: true, max: 80, pattern: SAFE_ID_RE, label: 'id' });
        if (err) return badRequest(res, err);
        res.json({ ok: true, cameraId: req.params.id, ptz: req.body || {}, message: 'Mock PTZ command accepted' });
    }));

    // 9. Inspection
    crud('/api/inspection-tasks', MOCK.inspectionTasks, 'it');
    crud('/api/inspector-tracks', MOCK.inspectorTracks, 'itrk');
    crud('/api/inspection-reports', MOCK.inspectionReports, 'irpt');

    // 10. Workorders enrichment
    crud('/api/preventive-maintenance', MOCK.preventiveMaintenance, 'pm');
    crud('/api/workorder-kpis', MOCK.workorderKpis, 'wkpi');
    crud('/api/knowledge-articles', MOCK.knowledgeArticles, 'ka');

    // 11. Analytics
    crud('/api/custom-dashboards', MOCK.customDashboards, 'cdb');
    crud('/api/correlation-analyses', MOCK.correlationAnalyses, 'ca');
    crud('/api/process-simulations', MOCK.processSimulations, 'psim');
    crud('/api/data-exports', MOCK.dataExports, 'de');

    // 12. System admin
    crud('/api/system-dictionaries', MOCK.systemDictionaries, 'sd');
    crud('/api/role-permissions', MOCK.rolePermissions, 'rp');
    crud('/api/bim-mappings', MOCK.bimMappings, 'bim');
    crud('/api/sso-providers', MOCK.ssoProviders, 'sso');

    // 13. Lab / quality
    crud('/api/lab-records', MOCK.labRecords, 'lr');
    crud('/api/instrument-calibrations', MOCK.instrumentCalibrations, 'ic');
    crud('/api/regulatory-reports', MOCK.regulatoryReports, 'rr');

    // 14. Dosing / chemical
    crud('/api/dosing-stations', MOCK.dosingStations, 'ds');
    crud('/api/chemical-inventory', MOCK.chemicalInventory, 'ci');
    crud('/api/chemical-consumption', MOCK.chemicalConsumption, 'cc');

    // 15. Common mock helpers
    app.get('/api/weather', wrap(async (req, res) => res.json({
        location: req.query.siteCode || 'SITE-EAST-01',
        temperature: 22 + (Math.random() * 8 - 4),
        humidity: 45 + randInt(0, 30),
        windSpeed: randInt(1, 12),
        condition: ['sunny', 'cloudy', 'light-rain', 'overcast'][randInt(0, 3)],
        updatedAt: now(),
    })));

    app.get('/api/personnel-summary', wrap(async (req, res) => res.json({
        siteCode: req.query.siteCode || null,
        total: 320 + randInt(-20, 20),
        inspection: 45 + randInt(-5, 5),
        maintenance: 62 + randInt(-5, 5),
        control: 38 + randInt(-3, 3),
        office: 120 + randInt(-10, 10),
        contractors: 55 + randInt(-5, 5),
        zones: [
            { name: '生产区 A', count: 80 + randInt(-5, 5) },
            { name: '生产区 B', count: 60 + randInt(-5, 5) },
            { name: '能源站', count: 35 + randInt(-3, 3) },
            { name: '办公楼', count: 120 + randInt(-10, 10) },
        ],
        updatedAt: now(),
    })));

    app.get('/api/compliance-summary', wrap(async (req, res) => res.json({
        siteCode: req.query.siteCode || null,
        period: req.query.period || '2026-06',
        overall: 88 + randInt(-3, 5),
        exceeded: 2 + randInt(0, 3),
        warning: 5 + randInt(0, 4),
        normal: 110 + randInt(-5, 5),
        items: [
            { name: '电耗强度', value: 0.42, unit: 'kWh/m³', status: 'normal' },
            { name: '碳排强度', value: 0.38, unit: 'tCO2/万', status: 'warning' },
            { name: '出水合规', value: 99.2, unit: '%', status: 'normal' },
            { name: '设备完好', value: 96.5, unit: '%', status: 'normal' },
        ],
        updatedAt: now(),
    })));

    app.get('/api/bigscreen/kpis', wrap(async (req, res) => res.json({
        siteCode: req.query.siteCode || null,
        items: [
            { id: 'bigscreen-kpi-1', value: `${(8.4 + Math.random()).toFixed(1)} MW`, sub: '实时总负荷', trend: '↑ 3%' },
            { id: 'bigscreen-kpi-2', value: `${(1240 + randInt(-50, 50)).toLocaleString()} kWh`, sub: '今日累计电耗', trend: '↓ 1.2%' },
        ],
        total: 2,
        updatedAt: now(),
    })));

    app.get('/api/bigscreen/alarm-ticker', wrap(async (req, res) => res.json({
        siteCode: req.query.siteCode || null,
        items: [
            { time: '09:12', level: '重要', message: '空压站 #2 排气温度偏高' },
            { time: '09:08', level: '一般', message: '办公楼 A 区照明回路离线' },
            { time: '08:55', level: '严重', message: '换热站循环泵频率异常' },
            { time: '08:41', level: '一般', message: '南门道闸未复位' },
            { time: '08:22', level: '重要', message: '污泥脱水机 #1 扭矩超限' },
        ],
        total: 5,
        updatedAt: now(),
    })));
}

const MOCK_PUBLIC_PREFIXES = [
    '/spare-parts', '/alarm-rules', '/alarm-notifications', '/predictive-warnings',
    '/process-point-tags', '/trend-groups', '/operation-tickets', '/process-boards',
    '/carbon-emissions', '/energy-optimization', '/energy-benchmarks',
    '/gas-monitor-points', '/fire-facilities', '/emergency-plans', '/personnel-positions', '/evacuation-routes',
    '/pipe-segments', '/manholes', '/cctv-inspections',
    '/video-recordings', '/ai-behavior-events', '/camera-presets', '/cameras/',
    '/inspection-tasks', '/inspector-tracks', '/inspection-reports',
    '/preventive-maintenance', '/workorder-kpis', '/knowledge-articles',
    '/custom-dashboards', '/correlation-analyses', '/process-simulations', '/data-exports',
    '/system-dictionaries', '/role-permissions', '/bim-mappings', '/sso-providers',
    '/lab-records', '/instrument-calibrations', '/regulatory-reports',
    '/dosing-stations', '/chemical-inventory', '/chemical-consumption',
    '/weather', '/personnel-summary', '/compliance-summary', '/bigscreen/',
];

module.exports = { registerMockApi, initMockData, MOCK_PUBLIC_PREFIXES };
