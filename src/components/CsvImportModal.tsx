import React, { useMemo, useRef, useState } from 'react';
import { Upload, X, CheckCircle, AlertCircle, RotateCcw, FileSpreadsheet } from 'lucide-react';
import { useJobStore } from '../store/useJobStore';
import {
    CSV_FIELD_LABELS,
    CSV_FIELD_ORDER,
    autoDetectColumnMapping,
    buildImportPreview,
    parseCsvText,
    type ColumnMapping,
    type CsvFieldKey,
    type CsvImportSummary,
    type CsvImportUndoRecord,
    type ParsedCsv,
} from '../utils/csvImport';

interface CsvImportModalProps {
    onClose: () => void;
}

type Step = 'upload' | 'preview' | 'result';

export const CsvImportModal: React.FC<CsvImportModalProps> = ({ onClose }) => {
    const { companies, importCsvData, undoCsvImport } = useJobStore();
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const [step, setStep] = useState<Step>('upload');
    const [fileName, setFileName] = useState<string>('');
    const [rawCsvInput, setRawCsvInput] = useState<string>('');
    const [parseError, setParseError] = useState<string | null>(null);
    const [parsedCsv, setParsedCsv] = useState<ParsedCsv | null>(null);
    const [mapping, setMapping] = useState<ColumnMapping>({
        company: null,
        role: null,
        date_applied: null,
        submitted_by: null,
        channel: null,
        status: null,
        outcome: null,
        responded: null,
    });
    const [resultSummary, setResultSummary] = useState<CsvImportSummary | null>(null);
    const [undoRecord, setUndoRecord] = useState<CsvImportUndoRecord | null>(null);
    const [wasUndone, setWasUndone] = useState(false);

    const preview = useMemo(() => {
        if (!parsedCsv) return null;
        return buildImportPreview(parsedCsv, mapping, companies);
    }, [parsedCsv, mapping, companies]);

    const loadCsvString = (text: string, sourceLabel: string) => {
        setParseError(null);
        const parsed = parseCsvText(text);
        if (parsed.headers.length === 0 || parsed.rows.length === 0) {
            setParseError('No data rows were found in this CSV. Include a header row and at least one data row.');
            return;
        }
        setFileName(sourceLabel);
        setParsedCsv(parsed);
        setMapping(autoDetectColumnMapping(parsed.headers));
        setStep('preview');
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const text = typeof reader.result === 'string' ? reader.result : '';
            loadCsvString(text, file.name);
        };
        reader.onerror = () => {
            setParseError('Could not read the selected file.');
        };
        reader.readAsText(file);
    };

    const handleMappingChange = (field: CsvFieldKey, value: string) => {
        setMapping((prev) => ({
            ...prev,
            [field]: value || null,
        }));
    };

    const handleRunImport = () => {
        if (!parsedCsv || !mapping.company || !mapping.role) return;
        const outcome = importCsvData(parsedCsv, mapping);
        setResultSummary(outcome.summary);
        setUndoRecord(outcome.undoRecord);
        setWasUndone(false);
        setStep('result');
    };

    const handleUndo = () => {
        if (!undoRecord || wasUndone) return;
        undoCsvImport(undoRecord);
        setWasUndone(true);
    };

    const handleReset = () => {
        setStep('upload');
        setFileName('');
        setRawCsvInput('');
        setParseError(null);
        setParsedCsv(null);
        setResultSummary(null);
        setUndoRecord(null);
        setWasUndone(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const canImport = Boolean(mapping.company && mapping.role && preview && preview.totalRows > 0);

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 overflow-y-auto">
            <div className="bg-gray-900 border border-gray-700 rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-800">
                    <div className="flex items-center gap-2.5">
                        <FileSpreadsheet className="text-blue-400" size={22} />
                        <div>
                            <h3 className="text-lg font-bold text-white">Import Companies &amp; Applications (CSV)</h3>
                            {fileName && step !== 'upload' && (
                                <p className="text-xs text-gray-400">{fileName}</p>
                            )}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="text-gray-400 hover:text-white p-1 rounded-lg"
                        aria-label="Close CSV import modal"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Body */}
                <div className="p-6 overflow-y-auto space-y-6">
                    {step === 'upload' && (
                        <div className="space-y-5">
                            <div className="border-2 border-dashed border-gray-700 rounded-xl p-8 text-center bg-gray-800/40">
                                <Upload className="mx-auto text-blue-400 mb-3" size={32} />
                                <p className="text-white font-medium mb-1">Choose a CSV file from your computer</p>
                                <p className="text-sm text-gray-400 mb-4">
                                    Auto-maps company, role, date applied, submitted by, channel, status, outcome, and responded. Existing data is never overwritten or deleted.
                                </p>
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept=".csv,text/csv,.txt"
                                    onChange={handleFileChange}
                                    className="hidden"
                                />
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-medium transition-colors"
                                >
                                    Select CSV File
                                </button>
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-300 mb-2">
                                    Or paste CSV text directly
                                </label>
                                <textarea
                                    rows={5}
                                    value={rawCsvInput}
                                    onChange={(e) => setRawCsvInput(e.target.value)}
                                    placeholder={'company,role,date_applied,channel,status\nAcme Security,Staff Security Engineer,2026-11-28,LinkedIn,Applied'}
                                    className="w-full bg-gray-800 border border-gray-700 rounded-lg p-3 text-sm text-white font-mono focus:ring-2 focus:ring-blue-500 outline-none"
                                />
                                <div className="mt-2 flex justify-end">
                                    <button
                                        type="button"
                                        disabled={!rawCsvInput.trim()}
                                        onClick={() => loadCsvString(rawCsvInput, 'Pasted CSV')}
                                        className="px-4 py-2 bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-white text-sm rounded-lg font-medium transition-colors"
                                    >
                                        Preview Pasted CSV
                                    </button>
                                </div>
                            </div>

                            {parseError && (
                                <div className="flex items-center gap-2 p-3 rounded-lg bg-red-900/40 border border-red-700 text-red-200 text-sm">
                                    <AlertCircle size={18} className="flex-shrink-0" />
                                    <span>{parseError}</span>
                                </div>
                            )}
                        </div>
                    )}

                    {step === 'preview' && preview && (
                        <div className="space-y-6">
                            {/* Summary stats */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-3">
                                    <div className="text-xs text-gray-400">CSV Rows</div>
                                    <div className="text-xl font-bold text-white">{preview.totalRows}</div>
                                </div>
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-3">
                                    <div className="text-xs text-gray-400">New Companies</div>
                                    <div className="text-xl font-bold text-blue-400">{preview.newCompaniesCount}</div>
                                </div>
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-3">
                                    <div className="text-xs text-gray-400">Existing Companies</div>
                                    <div className="text-xl font-bold text-purple-400">{preview.existingCompaniesMatchedCount}</div>
                                </div>
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-3">
                                    <div className="text-xs text-gray-400">Apps to Add</div>
                                    <div className="text-xl font-bold text-green-400">{preview.applicationsToAdd}</div>
                                </div>
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-3">
                                    <div className="text-xs text-gray-400">Duplicates</div>
                                    <div className="text-xl font-bold text-amber-400">{preview.duplicatesCount}</div>
                                </div>
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-3">
                                    <div className="text-xs text-gray-400">Skipped Rows</div>
                                    <div className="text-xl font-bold text-gray-300">{preview.skippedRowsCount}</div>
                                </div>
                            </div>

                            {/* Column Mapping */}
                            <div className="bg-gray-800/60 border border-gray-700 rounded-xl p-4 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h4 className="text-sm font-semibold text-white">
                                        Column Mapping ({preview.detectedColumns.length} detected columns)
                                    </h4>
                                    <span className="text-xs text-gray-400">
                                        Deduplicates on Company + Role + Date Applied
                                    </span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                    {CSV_FIELD_ORDER.map((field) => {
                                        const meta = CSV_FIELD_LABELS[field];
                                        return (
                                            <div key={field}>
                                                <label className="block text-xs font-medium text-gray-300 mb-1">
                                                    {meta.label} {meta.required && <span className="text-red-400">*</span>}
                                                </label>
                                                <select
                                                    value={mapping[field] ?? ''}
                                                    onChange={(e) => handleMappingChange(field, e.target.value)}
                                                    className="w-full bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-1.5 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none"
                                                >
                                                    <option value="">— Not mapped —</option>
                                                    {preview.detectedColumns.map((col) => (
                                                        <option key={col} value={col}>
                                                            {col}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        );
                                    })}
                                </div>
                                {(!mapping.company || !mapping.role) && (
                                    <p className="text-xs text-amber-300">
                                        Map both Company and Role columns to enable import.
                                    </p>
                                )}
                            </div>

                            {/* First 5 rows sample */}
                            <div>
                                <h4 className="text-sm font-semibold text-white mb-2">
                                    Sample Preview (first {preview.sampleRows.length} rows)
                                </h4>
                                <div className="overflow-x-auto border border-gray-700 rounded-lg">
                                    <table className="min-w-full divide-y divide-gray-700 text-sm">
                                        <thead className="bg-gray-800 text-gray-400 text-xs uppercase">
                                            <tr>
                                                <th className="px-3 py-2 text-left">Company</th>
                                                <th className="px-3 py-2 text-left">Role</th>
                                                <th className="px-3 py-2 text-left">Date</th>
                                                <th className="px-3 py-2 text-left">Mapped Status</th>
                                                <th className="px-3 py-2 text-left">Source</th>
                                                <th className="px-3 py-2 text-left">Action</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-800 text-gray-200">
                                            {preview.sampleRows.map((row) => (
                                                <tr key={row.rowIndex}>
                                                    <td className="px-3 py-2 font-medium">{row.company || <span className="text-gray-500">—</span>}</td>
                                                    <td className="px-3 py-2">{row.role || <span className="text-gray-500">—</span>}</td>
                                                    <td className="px-3 py-2 font-mono text-xs text-gray-400">{row.dateApplied || '—'}</td>
                                                    <td className="px-3 py-2">
                                                        <span>{row.mappedStatus}</span>
                                                        {row.rawStatus && row.rawStatus.toLowerCase() !== row.mappedStatus.toLowerCase() && (
                                                            <span className="block text-xs text-gray-500">raw: {row.rawStatus}</span>
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-2 text-xs text-gray-400">{row.source || '—'}</td>
                                                    <td className="px-3 py-2">
                                                        {row.disposition === 'add' && (
                                                            <span className="px-2 py-0.5 text-xs rounded-full bg-green-500/20 text-green-300">Add</span>
                                                        )}
                                                        {row.disposition === 'duplicate' && (
                                                            <span className="px-2 py-0.5 text-xs rounded-full bg-amber-500/20 text-amber-300">Duplicate</span>
                                                        )}
                                                        {row.disposition === 'skipped' && (
                                                            <span className="px-2 py-0.5 text-xs rounded-full bg-gray-700 text-gray-300" title={row.skipReason}>
                                                                Skip
                                                            </span>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    )}

                    {step === 'result' && resultSummary && (
                        <div className="space-y-5">
                            <div className={`p-4 rounded-xl border flex items-start gap-3 ${wasUndone ? 'bg-amber-900/20 border-amber-700/60' : 'bg-green-900/20 border-green-700/60'}`}>
                                <CheckCircle className={wasUndone ? 'text-amber-400 flex-shrink-0 mt-0.5' : 'text-green-400 flex-shrink-0 mt-0.5'} size={22} />
                                <div>
                                    <h4 className="text-base font-bold text-white">
                                        {wasUndone ? 'Import Undone' : 'CSV Import Complete'}
                                    </h4>
                                    <p className="text-sm text-gray-300 mt-0.5">
                                        {wasUndone
                                            ? 'All companies and applications added by this import run have been removed. Pre-existing records were untouched.'
                                            : 'Your companies and applications were merged without overwriting any existing records.'}
                                    </p>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                                    <div className="text-xs text-gray-400">Companies Created</div>
                                    <div className="text-2xl font-bold text-blue-400">{resultSummary.companiesCreated}</div>
                                </div>
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                                    <div className="text-xs text-gray-400">Applications Added</div>
                                    <div className="text-2xl font-bold text-green-400">{resultSummary.applicationsAdded}</div>
                                </div>
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                                    <div className="text-xs text-gray-400">Duplicates Skipped</div>
                                    <div className="text-2xl font-bold text-amber-400">{resultSummary.duplicatesSkipped}</div>
                                </div>
                                <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                                    <div className="text-xs text-gray-400">Rows Skipped</div>
                                    <div className="text-2xl font-bold text-gray-300">{resultSummary.rowsSkipped}</div>
                                </div>
                            </div>

                            {undoRecord && (resultSummary.companiesCreated > 0 || resultSummary.applicationsAdded > 0) && !wasUndone && (
                                <div className="flex items-center justify-between p-4 bg-gray-800/70 border border-gray-700 rounded-lg">
                                    <span className="text-sm text-gray-300">
                                        Need to roll back this import run?
                                    </span>
                                    <button
                                        type="button"
                                        onClick={handleUndo}
                                        className="flex items-center gap-2 px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white text-sm rounded-lg font-medium transition-colors"
                                    >
                                        <RotateCcw size={15} />
                                        Undo This Import
                                    </button>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="px-6 py-4 border-t border-gray-800 flex items-center justify-between gap-3">
                    {step === 'upload' && (
                        <>
                            <span className="text-xs text-gray-500">All CSV parsing happens locally in your browser.</span>
                            <button
                                type="button"
                                onClick={onClose}
                                className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white text-sm rounded-lg font-medium transition-colors"
                            >
                                Cancel
                            </button>
                        </>
                    )}

                    {step === 'preview' && (
                        <>
                            <button
                                type="button"
                                onClick={handleReset}
                                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm rounded-lg font-medium transition-colors"
                            >
                                Back
                            </button>
                            <div className="flex items-center gap-3">
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white text-sm rounded-lg font-medium transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    disabled={!canImport}
                                    onClick={handleRunImport}
                                    className="px-5 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-sm rounded-lg font-medium transition-colors"
                                >
                                    Import {preview?.applicationsToAdd ?? 0} Application{(preview?.applicationsToAdd ?? 0) === 1 ? '' : 's'}
                                </button>
                            </div>
                        </>
                    )}

                    {step === 'result' && (
                        <>
                            <button
                                type="button"
                                onClick={handleReset}
                                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm rounded-lg font-medium transition-colors"
                            >
                                Import Another CSV
                            </button>
                            <button
                                type="button"
                                onClick={onClose}
                                className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm rounded-lg font-medium transition-colors"
                            >
                                Done
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};
