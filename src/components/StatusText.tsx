import type { AmbulanceStatus, DataTransparencyLabel, IncidentPriority, IncidentStatus } from '../types/ecosystem.ts';

export function priorityColorClass(priority: IncidentPriority): string {
  switch (priority) {
    case 'Critical':
      return 'text-[#E52B32]';
    case 'High':
      return 'text-[#B86E00]';
    case 'Moderate':
      return 'text-[#1B6EC2]';
    case 'Low':
      return 'text-[#187A50]';
  }
}

export function incidentStatusColorClass(status: IncidentStatus): string {
  if (status === 'Resolved') return 'text-[#187A50]';
  if (status === 'False Alarm') return 'text-[#6B7280]';
  if (status === 'Pending Verification' || status === 'Detected') return 'text-[#B86E00]';
  if (status === 'Confirmed') return 'text-[#E52B32]';
  return 'text-[#1B6EC2]';
}

export function ambulanceStatusColorClass(status: AmbulanceStatus): string {
  if (status === 'Available') return 'text-[#187A50]';
  if (status === 'Unavailable') return 'text-[#6B7280]';
  return 'text-[#1B6EC2]';
}

export function dataLabelColorClass(label: DataTransparencyLabel): string {
  switch (label) {
    case 'LIVE':
      return 'text-[#187A50]';
    case 'SIMULATED':
      return 'text-[#B86E00]';
    case 'RULE-BASED':
    case 'ML BASELINE':
      return 'text-[#1B6EC2]';
    case 'PENDING':
      return 'text-[#B86E00]';
    case 'OFFLINE':
    case 'UNAVAILABLE':
      return 'text-[#6B7280]';
  }
}

export function DataSourceTag({
  label,
  className = '',
}: {
  label: DataTransparencyLabel;
  className?: string;
}) {
  return (
    <span
      className={`font-mono text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap ${dataLabelColorClass(label)} ${className}`}
    >
      [{label}]
    </span>
  );
}

export function formatTimeShort(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export function formatRelativeMin(iso: string): string {
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  return `${hrs}h ago`;
}
