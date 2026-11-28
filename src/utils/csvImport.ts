import type { Application, ApplicationStatus, Company } from '../types';

export type CsvFieldKey =
    | 'company'
    | 'role'
    | 'date_applied'
    | 'submitted_by'
    | 'channel'
    | 'status'
    | 'outcome'
    | 'responded';

export type ColumnMapping = Record<CsvFieldKey, string | null>;

export const CSV_FIELD_LABELS: Record<CsvFieldKey, { label: string; required?: boolean }> = {
    company: { label: 'Company', required: true },
    role: { label: 'Role / Position', required: true },
    date_applied: { label: 'Date Applied' },
    submitted_by: { label: 'Submitted By' },
    channel: { label: 'Channel / Source' },
    status: { label: 'Status' },
    outcome: { label: 'Outcome' },
    responded: { label: 'Responded' },
};

export const CSV_FIELD_ORDER: CsvFieldKey[] = [
    'company',
    'role',
    'date_applied',
    'submitted_by',
    'channel',
    'status',
    'outcome',
    'responded',
];

export interface ParsedCsv {
    headers: string[];
    rows: Record<string, string>[];
}

export interface PreviewRow {
    rowIndex: number;
    company: string;
    role: string;
    dateApplied: string;
    mappedStatus: ApplicationStatus;
    rawStatus: string;
    source: string;
    disposition: 'add' | 'duplicate' | 'skipped';
    skipReason?: string;
}

export interface CsvImportPreview {
    totalRows: number;
    detectedColumns: string[];
    newCompaniesCount: number;
    existingCompaniesMatchedCount: number;
    applicationsToAdd: number;
    duplicatesCount: number;
    skippedRowsCount: number;
    sampleRows: PreviewRow[];
}

export interface CsvImportSummary {
    companiesCreated: number;
    applicationsAdded: number;
    duplicatesSkipped: number;
    rowsSkipped: number;
}

export interface CsvImportUndoRecord {
    createdCompanyIds: string[];
    addedApplicationIdsByCompany: Record<string, string[]>;
}

export interface CsvImportPlan {
    updatedCompanies: Company[];
    summary: CsvImportSummary;
    undoRecord: CsvImportUndoRecord;
}

const FIELD_ALIASES: Record<CsvFieldKey, string[]> = {
    company: ['company', 'company_name', 'companyname', 'employer', 'organization', 'org', 'account', 'firm'],
    role: ['role', 'position', 'title', 'job_title', 'jobtitle', 'job', 'role_title', 'opening'],
    date_applied: ['date_applied', 'dateapplied', 'applied_date', 'applieddate', 'date', 'submitted_date', 'application_date', 'applied_on'],
    submitted_by: ['submitted_by', 'submittedby', 'submitted', 'owner', 'applicant', 'by', 'submitter'],
    channel: ['channel', 'source', 'platform', 'via', 'job_board', 'jobboard', 'application_channel', 'method'],
    status: ['status', 'stage', 'application_status', 'state', 'tracker_status', 'current_status'],
    outcome: ['outcome', 'result', 'decision', 'final_outcome', 'disposition'],
    responded: ['responded', 'response', 'reply', 'replied', 'heard_back', 'got_response', 'callback'],
};

function normalizeHeaderKey(header: string): string {
    return header
        .replace(/^\uFEFF/, '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

export function normalizeTextKey(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Normalizes a date value into YYYY-MM-DD when parseable so dedupe keys and
 * stored appliedDate values stay consistent across formats.
 */
export function normalizeDateValue(raw: string | undefined): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';

    const isoPrefix = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoPrefix) {
        const year = Number(isoPrefix[1]);
        const month = Number(isoPrefix[2]);
        const day = Number(isoPrefix[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }

    const slashDate = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (slashDate) {
        const month = Number(slashDate[1]);
        const day = Number(slashDate[2]);
        let year = Number(slashDate[3]);
        if (year < 100) year += 2000;
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }

    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString().slice(0, 10);
    }

    return trimmed;
}

/**
 * RFC 4180 CSV parser supporting quoted fields, escaped quotes, embedded
 * commas, embedded newlines, and UTF-8 BOM.
 */
export function parseCsvText(input: string): ParsedCsv {
    const text = input.replace(/^\uFEFF/, '');
    const matrix: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        const next = text[i + 1];

        if (inQuotes) {
            if (ch === '"' && next === '"') {
                cell += '"';
                i++;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                cell += ch;
            }
            continue;
        }

        if (ch === '"') {
            inQuotes = true;
        } else if (ch === ',') {
            row.push(cell);
            cell = '';
        } else if (ch === '\r' && next === '\n') {
            row.push(cell);
            matrix.push(row);
            row = [];
            cell = '';
            i++;
        } else if (ch === '\n' || ch === '\r') {
            row.push(cell);
            matrix.push(row);
            row = [];
            cell = '';
        } else {
            cell += ch;
        }
    }

    if (cell.length > 0 || row.length > 0) {
        row.push(cell);
        matrix.push(row);
    }

    const nonEmptyMatrix = matrix.filter((r) => r.some((v) => v.trim().length > 0));
    if (nonEmptyMatrix.length === 0) {
        return { headers: [], rows: [] };
    }

    const rawHeaders = nonEmptyMatrix[0].map((h) => h.trim());
    const headers: string[] = [];
    const seen = new Map<string, number>();
    for (let idx = 0; idx < rawHeaders.length; idx++) {
        const base = rawHeaders[idx] || `Column ${idx + 1}`;
        const count = seen.get(base) || 0;
        seen.set(base, count + 1);
        headers.push(count === 0 ? base : `${base} (${count + 1})`);
    }

    const rows: Record<string, string>[] = [];
    for (let r = 1; r < nonEmptyMatrix.length; r++) {
        const values = nonEmptyMatrix[r];
        const record: Record<string, string> = {};
        for (let c = 0; c < headers.length; c++) {
            record[headers[c]] = (values[c] ?? '').trim();
        }
        rows.push(record);
    }

    return { headers, rows };
}

/**
 * Automatically maps detected CSV headers to target JobHunter fields.
 */
export function autoDetectColumnMapping(headers: string[]): ColumnMapping {
    const mapping: ColumnMapping = {
        company: null,
        role: null,
        date_applied: null,
        submitted_by: null,
        channel: null,
        status: null,
        outcome: null,
        responded: null,
    };

    const normalizedHeaders = headers.map((header) => ({
        original: header,
        normalized: normalizeHeaderKey(header),
    }));
    const usedHeaders = new Set<string>();

    // Pass 1: exact normalized match against known aliases
    for (const field of CSV_FIELD_ORDER) {
        const aliases = FIELD_ALIASES[field];
        const match = normalizedHeaders.find(
            (h) => !usedHeaders.has(h.original) && aliases.includes(h.normalized)
        );
        if (match) {
            mapping[field] = match.original;
            usedHeaders.add(match.original);
        }
    }

    // Pass 2: substring fallback for headers like "Company Name (Target)"
    for (const field of CSV_FIELD_ORDER) {
        if (mapping[field]) continue;
        const aliases = FIELD_ALIASES[field];
        const match = normalizedHeaders.find(
            (h) => !usedHeaders.has(h.original) && aliases.some((alias) => h.normalized.includes(alias))
        );
        if (match) {
            mapping[field] = match.original;
            usedHeaders.add(match.original);
        }
    }

    return mapping;
}

/**
 * Maps raw tracker status / outcome text into a valid JobHunter ApplicationStatus.
 */
export function mapApplicationStatus(rawStatus: string, rawOutcome: string, dateApplied: string): ApplicationStatus {
    const combined = `${rawOutcome} ${rawStatus}`.trim().toLowerCase();

    if (!combined) {
        return dateApplied ? 'Applied' : 'Not Applied';
    }
    if (/\b(accept\w*|hired|signed)\b/.test(combined)) {
        return 'Accepted';
    }
    if (/\b(declin\w*|withdr\w*|passed|opted out)\b/.test(combined)) {
        return 'Declined';
    }
    if (/\b(offer\w*)\b/.test(combined)) {
        return 'Offer';
    }
    if (/\b(reject\w*|not selected|no longer|closed|unsuccessful|turned down|denied|eliminated)\b/.test(combined)) {
        return 'Rejected';
    }
    if (/\b(interview\w*|onsite|panel|final|hiring manager|technical|hm round|loop)\b/.test(combined)) {
        return 'Interview';
    }
    if (/\b(phone|screen\w*|recruiter|intro call|initial call)\b/.test(combined)) {
        return 'Phone Screen';
    }
    if (/\b(not applied|draft|saved|to apply|todo|wishlist|target|backlog|queued)\b/.test(combined)) {
        return 'Not Applied';
    }
    return 'Applied';
}

export function buildApplicationNotes(fields: {
    channel: string;
    submittedBy: string;
    rawStatus: string;
    outcome: string;
    responded: string;
}): string | undefined {
    const parts: string[] = [];
    if (fields.channel) parts.push(`Source: ${fields.channel}`);
    if (fields.submittedBy) parts.push(`Submitted by: ${fields.submittedBy}`);
    if (fields.rawStatus) parts.push(`Tracker status: ${fields.rawStatus}`);
    if (fields.outcome) parts.push(`Outcome: ${fields.outcome}`);
    if (fields.responded) parts.push(`Responded: ${fields.responded}`);
    return parts.length > 0 ? parts.join(' | ') : undefined;
}

export function makeDedupeKey(companyName: string, role: string, dateApplied: string): string {
    return `${normalizeTextKey(companyName)}||${normalizeTextKey(role)}||${normalizeDateValue(dateApplied)}`;
}

function collectExistingDedupeKeys(companies: Company[]): Set<string> {
    const keys = new Set<string>();
    for (const company of companies) {
        for (const app of company.applications || []) {
            keys.add(makeDedupeKey(company.name, app.position, app.appliedDate || ''));
        }
    }
    return keys;
}

function getFieldValue(row: Record<string, string>, mapping: ColumnMapping, field: CsvFieldKey): string {
    const column = mapping[field];
    if (!column) return '';
    return (row[column] ?? '').trim();
}

function createEmptyCompany(name: string): Company {
    return {
        id: crypto.randomUUID(),
        name,
        rating: 0,
        relocationUncertain: false,
        linkedinConnection: false,
        contacts: [],
        applications: [],
        researchStatus: 'Pending',
        interviewPrep: {
            investorRelationsReviewed: false,
            headlinesReviewed: false,
            tiara: {
                trends: '',
                insights: '',
                advice: '',
                resources: '',
                assignments: '',
            },
            commonQuestionsAnswers: {
                tellMeAboutYourself: '',
                whyUs: '',
                whyRole: '',
                whyIndustry: '',
            },
        },
        dateAdded: new Date().toISOString(),
    };
}

/**
 * Computes a read-only preview of what importing this CSV with the given mapping
 * will do against the current company list.
 */
export function buildImportPreview(
    parsed: ParsedCsv,
    mapping: ColumnMapping,
    existingCompanies: Company[]
): CsvImportPreview {
    const existingByName = new Map<string, Company>();
    for (const c of existingCompanies) {
        existingByName.set(normalizeTextKey(c.name), c);
    }

    const dedupeKeys = collectExistingDedupeKeys(existingCompanies);
    const newCompanyNames = new Set<string>();
    const matchedExistingNames = new Set<string>();

    let applicationsToAdd = 0;
    let duplicatesCount = 0;
    let skippedRowsCount = 0;
    const sampleRows: PreviewRow[] = [];

    for (let i = 0; i < parsed.rows.length; i++) {
        const row = parsed.rows[i];
        const company = getFieldValue(row, mapping, 'company');
        const role = getFieldValue(row, mapping, 'role');
        const dateRaw = getFieldValue(row, mapping, 'date_applied');
        const dateApplied = normalizeDateValue(dateRaw);
        const submittedBy = getFieldValue(row, mapping, 'submitted_by');
        const channel = getFieldValue(row, mapping, 'channel');
        const rawStatus = getFieldValue(row, mapping, 'status');
        const outcome = getFieldValue(row, mapping, 'outcome');
        const mappedStatus = mapApplicationStatus(rawStatus, outcome, dateApplied);
        const source = [channel, submittedBy ? `by ${submittedBy}` : ''].filter(Boolean).join(' · ');

        let disposition: PreviewRow['disposition'] = 'add';
        let skipReason: string | undefined;

        if (!company || !role) {
            disposition = 'skipped';
            skipReason = !company && !role ? 'Missing company & role' : !company ? 'Missing company' : 'Missing role';
            skippedRowsCount++;
        } else {
            const key = makeDedupeKey(company, role, dateApplied);
            if (dedupeKeys.has(key)) {
                disposition = 'duplicate';
                duplicatesCount++;
            } else {
                dedupeKeys.add(key);
                applicationsToAdd++;
                const companyKey = normalizeTextKey(company);
                if (existingByName.has(companyKey)) {
                    matchedExistingNames.add(companyKey);
                } else {
                    newCompanyNames.add(companyKey);
                }
            }
        }

        if (sampleRows.length < 5) {
            sampleRows.push({
                rowIndex: i + 1,
                company,
                role,
                dateApplied,
                mappedStatus,
                rawStatus,
                source,
                disposition,
                skipReason,
            });
        }
    }

    return {
        totalRows: parsed.rows.length,
        detectedColumns: parsed.headers,
        newCompaniesCount: newCompanyNames.size,
        existingCompaniesMatchedCount: matchedExistingNames.size,
        applicationsToAdd,
        duplicatesCount,
        skippedRowsCount,
        sampleRows,
    };
}

/**
 * Produces a non-destructive merge plan and undo record for importing the CSV.
 * Never overwrites or deletes existing companies or applications, and never
 * invents industry/location/website for newly created companies.
 */
export function planCsvImport(
    parsed: ParsedCsv,
    mapping: ColumnMapping,
    existingCompanies: Company[]
): CsvImportPlan {
    const clonedCompanies: Company[] = existingCompanies.map((c) => ({
        ...c,
        applications: [...(c.applications || [])],
    }));

    const companyByKey = new Map<string, Company>();
    for (const c of clonedCompanies) {
        companyByKey.set(normalizeTextKey(c.name), c);
    }

    const dedupeKeys = collectExistingDedupeKeys(clonedCompanies);
    const createdCompanies: Company[] = [];
    const createdCompanyIds: string[] = [];
    const addedApplicationIdsByCompany: Record<string, string[]> = {};

    let applicationsAdded = 0;
    let duplicatesSkipped = 0;
    let rowsSkipped = 0;

    for (const row of parsed.rows) {
        const companyName = getFieldValue(row, mapping, 'company');
        const role = getFieldValue(row, mapping, 'role');
        if (!companyName || !role) {
            rowsSkipped++;
            continue;
        }

        const dateApplied = normalizeDateValue(getFieldValue(row, mapping, 'date_applied'));
        const dedupeKey = makeDedupeKey(companyName, role, dateApplied);
        if (dedupeKeys.has(dedupeKey)) {
            duplicatesSkipped++;
            continue;
        }
        dedupeKeys.add(dedupeKey);

        const companyKey = normalizeTextKey(companyName);
        let targetCompany = companyByKey.get(companyKey);
        if (!targetCompany) {
            targetCompany = createEmptyCompany(companyName);
            companyByKey.set(companyKey, targetCompany);
            createdCompanies.push(targetCompany);
            createdCompanyIds.push(targetCompany.id);
        }

        const rawStatus = getFieldValue(row, mapping, 'status');
        const outcome = getFieldValue(row, mapping, 'outcome');
        const channel = getFieldValue(row, mapping, 'channel');
        const submittedBy = getFieldValue(row, mapping, 'submitted_by');
        const responded = getFieldValue(row, mapping, 'responded');

        const newApplication: Application = {
            id: crypto.randomUUID(),
            companyId: targetCompany.id,
            position: role,
            status: mapApplicationStatus(rawStatus, outcome, dateApplied),
            ...(dateApplied ? { appliedDate: dateApplied } : {}),
            ...(buildApplicationNotes({ channel, submittedBy, rawStatus, outcome, responded })
                ? { notes: buildApplicationNotes({ channel, submittedBy, rawStatus, outcome, responded }) }
                : {}),
        };

        targetCompany.applications.push(newApplication);
        if (!addedApplicationIdsByCompany[targetCompany.id]) {
            addedApplicationIdsByCompany[targetCompany.id] = [];
        }
        addedApplicationIdsByCompany[targetCompany.id].push(newApplication.id);
        applicationsAdded++;
    }

    // Place newly created companies at the top (matching addCompany convention) without disturbing existing ones
    const updatedCompanies = [...createdCompanies, ...clonedCompanies];

    return {
        updatedCompanies,
        summary: {
            companiesCreated: createdCompanyIds.length,
            applicationsAdded,
            duplicatesSkipped,
            rowsSkipped,
        },
        undoRecord: {
            createdCompanyIds,
            addedApplicationIdsByCompany,
        },
    };
}

/**
 * Reverts only the companies and applications created by a specific import run.
 */
export function applyUndoCsvImport(
    currentCompanies: Company[],
    undoRecord: CsvImportUndoRecord
): Company[] {
    const createdSet = new Set(undoRecord.createdCompanyIds);
    return currentCompanies
        .filter((company) => !createdSet.has(company.id))
        .map((company) => {
            const addedAppIds = undoRecord.addedApplicationIdsByCompany[company.id];
            if (!addedAppIds || addedAppIds.length === 0) return company;
            const removeSet = new Set(addedAppIds);
            return {
                ...company,
                applications: (company.applications || []).filter((app) => !removeSet.has(app.id)),
            };
        });
}
