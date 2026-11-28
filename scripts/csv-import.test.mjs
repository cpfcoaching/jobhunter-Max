import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import ts from 'typescript';

function loadTs(relativePath) {
    const source = readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
    const transpiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
        },
    }).outputText;
    const mod = { exports: {} };
    vm.runInNewContext(transpiled, {
        module: mod,
        exports: mod.exports,
        crypto: { randomUUID },
        Date,
        Set,
        Map,
        console,
        require: () => {
            throw new Error(`Unexpected require in ${relativePath}`);
        },
    });
    return mod.exports;
}

const csvImport = loadTs('src/utils/csvImport.ts');
const dataExport = loadTs('src/utils/dataExport.ts');

test('parseCsvText handles BOM, CRLF, quoted commas, escaped quotes, and embedded newlines', () => {
    const raw = '\uFEFFcompany,role,date_applied,status\r\n"Acme, Inc.","Director, ""Cyber"" Security",2026-11-28,"Applied\nVia Referral"\r\n\r\n';
    const parsed = csvImport.parseCsvText(raw);
    assert.deepEqual(Array.from(parsed.headers), ['company', 'role', 'date_applied', 'status']);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].company, 'Acme, Inc.');
    assert.equal(parsed.rows[0].role, 'Director, "Cyber" Security');
    assert.equal(parsed.rows[0].status, 'Applied\nVia Referral');
});

test('autoDetectColumnMapping maps all 8 canonical tracker columns and common aliases', () => {
    const mapping = csvImport.autoDetectColumnMapping([
        'company', 'role', 'date_applied', 'submitted_by', 'channel', 'status', 'outcome', 'responded',
    ]);
    assert.equal(mapping.company, 'company');
    assert.equal(mapping.role, 'role');
    assert.equal(mapping.date_applied, 'date_applied');
    assert.equal(mapping.submitted_by, 'submitted_by');
    assert.equal(mapping.channel, 'channel');
    assert.equal(mapping.status, 'status');
    assert.equal(mapping.outcome, 'outcome');
    assert.equal(mapping.responded, 'responded');

    const aliasMapping = csvImport.autoDetectColumnMapping(['Employer', 'Job Title', 'Applied Date', 'Platform', 'Stage']);
    assert.equal(aliasMapping.company, 'Employer');
    assert.equal(aliasMapping.role, 'Job Title');
    assert.equal(aliasMapping.date_applied, 'Applied Date');
    assert.equal(aliasMapping.channel, 'Platform');
    assert.equal(aliasMapping.status, 'Stage');
});

test('mapApplicationStatus maps raw statuses accurately and preserves raw tracker values in notes', () => {
    assert.equal(csvImport.mapApplicationStatus('Submitted', '', '2026-11-20'), 'Applied');
    assert.equal(csvImport.mapApplicationStatus('Recruiter Screen', '', '2026-11-20'), 'Phone Screen');
    assert.equal(csvImport.mapApplicationStatus('Hiring Manager Interview', '', '2026-11-20'), 'Interview');
    assert.equal(csvImport.mapApplicationStatus('Active', 'Offer Received', '2026-11-20'), 'Offer');
    assert.equal(csvImport.mapApplicationStatus('Closed', 'Rejected', '2026-11-20'), 'Rejected');
    assert.equal(csvImport.mapApplicationStatus('Withdrew', '', '2026-11-20'), 'Declined');
    assert.equal(csvImport.mapApplicationStatus('Offer Accepted', '', '2026-11-20'), 'Accepted');
    assert.equal(csvImport.mapApplicationStatus('Draft', '', ''), 'Not Applied');

    const notes = csvImport.buildApplicationNotes({
        channel: 'LinkedIn',
        submittedBy: 'Self',
        rawStatus: 'HM Loop Scheduled',
        outcome: 'In Progress',
        responded: 'Yes',
    });
    assert.match(notes, /Source: LinkedIn/);
    assert.match(notes, /Submitted by: Self/);
    assert.match(notes, /Tracker status: HM Loop Scheduled/);
    assert.match(notes, /Outcome: In Progress/);
    assert.match(notes, /Responded: Yes/);
});

test('creates missing companies without inventing industry/location/website and preserves existing records', () => {
    const existing = [
        {
            id: 'existing-1',
            name: 'Existing Corp',
            industry: 'FinTech',
            location: 'New York, NY',
            website: 'https://existing.example.com',
            rating: 3,
            relocationUncertain: false,
            linkedinConnection: true,
            contacts: [],
            applications: [
                { id: 'app-existing', companyId: 'existing-1', position: 'CISO', status: 'Interview', appliedDate: '2026-11-01' },
            ],
            researchStatus: 'Completed',
            interviewPrep: {
                investorRelationsReviewed: true,
                headlinesReviewed: true,
                tiara: { trends: '', insights: '', advice: '', resources: '', assignments: '' },
                commonQuestionsAnswers: { tellMeAboutYourself: '', whyUs: '', whyRole: '', whyIndustry: '' },
            },
            dateAdded: '2026-11-01T00:00:00.000Z',
        },
    ];

    const csv = [
        'company,role,date_applied,submitted_by,channel,status,outcome,responded',
        'Existing Corp,CISO,2026-11-01,Self,LinkedIn,Interview,,Yes',
        'Existing Corp,VP Security,11/28/2026,Self,Referral,Phone Screen,,Yes',
        'Brand New Co,Security Architect,2026-11-28,Coach,Direct,Applied,,No',
        ',Missing Company Role,2026-11-28,Self,LinkedIn,Applied,,No',
        'Missing Role Co,,2026-11-28,Self,LinkedIn,Applied,,No',
    ].join('\n');

    const parsed = csvImport.parseCsvText(csv);
    const mapping = csvImport.autoDetectColumnMapping(parsed.headers);
    const preview = csvImport.buildImportPreview(parsed, mapping, existing);

    assert.equal(preview.totalRows, 5);
    assert.equal(preview.newCompaniesCount, 1);
    assert.equal(preview.existingCompaniesMatchedCount, 1);
    assert.equal(preview.applicationsToAdd, 2);
    assert.equal(preview.duplicatesCount, 1);
    assert.equal(preview.skippedRowsCount, 2);
    assert.equal(preview.sampleRows.length, 5);

    const plan = csvImport.planCsvImport(parsed, mapping, existing);
    assert.deepEqual(JSON.parse(JSON.stringify(plan.summary)), {
        companiesCreated: 1,
        applicationsAdded: 2,
        duplicatesSkipped: 1,
        rowsSkipped: 2,
    });

    const newCo = plan.updatedCompanies.find((c) => c.name === 'Brand New Co');
    assert.ok(newCo);
    assert.equal(newCo.industry, undefined);
    assert.equal(newCo.location, undefined);
    assert.equal(newCo.website, undefined);
    assert.equal(newCo.applications.length, 1);
    assert.equal(newCo.applications[0].appliedDate, '2026-11-28');

    const existingCo = plan.updatedCompanies.find((c) => c.id === 'existing-1');
    assert.equal(existingCo.industry, 'FinTech');
    assert.equal(existingCo.location, 'New York, NY');
    assert.equal(existingCo.applications.length, 2);

    // Undo reverts ONLY the newly created company and added application
    const undone = csvImport.applyUndoCsvImport(plan.updatedCompanies, plan.undoRecord);
    assert.equal(undone.length, 1);
    assert.equal(undone[0].id, 'existing-1');
    assert.equal(undone[0].applications.length, 1);
    assert.equal(undone[0].applications[0].id, 'app-existing');
});

test('58-row batch imports cleanly, re-import skips all 58 duplicates, and JSON export round-trips', () => {
    const lines = ['company,role,date_applied,submitted_by,channel,status,outcome,responded'];
    for (let i = 1; i <= 58; i++) {
        // 53 distinct companies (last 5 companies have 2 roles each)
        const companyNum = i <= 53 ? i : i - 5;
        lines.push(`Company ${companyNum},Security Role ${i},2026-11-28,Self,LinkedIn,Applied,,No`);
    }
    const parsed = csvImport.parseCsvText(lines.join('\n'));
    const mapping = csvImport.autoDetectColumnMapping(parsed.headers);

    const firstRun = csvImport.planCsvImport(parsed, mapping, []);
    assert.equal(firstRun.summary.companiesCreated, 53);
    assert.equal(firstRun.summary.applicationsAdded, 58);
    assert.equal(firstRun.summary.duplicatesSkipped, 0);
    assert.equal(firstRun.summary.rowsSkipped, 0);

    const secondRun = csvImport.planCsvImport(parsed, mapping, firstRun.updatedCompanies);
    assert.equal(secondRun.summary.companiesCreated, 0);
    assert.equal(secondRun.summary.applicationsAdded, 0);
    assert.equal(secondRun.summary.duplicatesSkipped, 58);

    const exported = dataExport.buildWorkspaceExportPayload({ companies: firstRun.updatedCompanies });
    assert.equal(exported.companies.length, 53);
    const totalExportedApps = exported.companies.reduce((sum, c) => sum + c.applications.length, 0);
    assert.equal(totalExportedApps, 58);
});
