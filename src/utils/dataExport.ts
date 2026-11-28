import type { Appointment, Company } from '../types';
import type { AiModel, Resume } from '../types/ai';

export interface ExportableWorkspaceData {
    companies: Company[];
    appointments?: Appointment[];
    resumes?: Resume[];
    aiSettings?: AiModel;
}

export interface WorkspaceExportPayload {
    exportedAt: string;
    version: number;
    companies: Company[];
    appointments: Appointment[];
    resumes: Resume[];
    aiSettings?: AiModel;
}

/**
 * Builds a clean, non-sensitive JSON snapshot of workspace data suitable for
 * backup and CSV import round-trip verification.
 */
export function buildWorkspaceExportPayload(state: ExportableWorkspaceData): WorkspaceExportPayload {
    return {
        exportedAt: new Date().toISOString(),
        version: 1,
        companies: state.companies || [],
        appointments: state.appointments || [],
        resumes: state.resumes || [],
        ...(state.aiSettings ? { aiSettings: state.aiSettings } : {}),
    };
}

/**
 * Triggers a browser download of the serialized workspace JSON.
 */
export function downloadWorkspaceData(state: ExportableWorkspaceData): void {
    const payload = buildWorkspaceExportPayload(state);
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const dateStamp = payload.exportedAt.slice(0, 10);
    const link = document.createElement('a');
    link.href = url;
    link.download = `jobhunter-data-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}
