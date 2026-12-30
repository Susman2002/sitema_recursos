import type {
  ContractRelationType,
  LaborRelationInfo,
  LaborRelationType,
} from '@rrhh/contracts';

export const LABOR_RELATION_LABELS: Record<LaborRelationType, string> = {
  ITEM: 'Item',
  EVENTUAL: 'Eventual',
  CONTRATO: 'Contrato',
};

export const CONTRACT_RELATION_LABELS: Record<ContractRelationType, string> = {
  ESTATUTARIA: 'Relación Estatutaria',
  ADMINISTRATIVA_CIVIL: 'Relación Administrativa/Civil',
};

export function laborRelationLabel(type: LaborRelationType | null): string {
  return type ? LABOR_RELATION_LABELS[type] : 'Sin registrar';
}

export function laborRelationSummary(info: LaborRelationInfo): string {
  switch (info.laborRelationType) {
    case 'ITEM':
      return info.itemNumber !== null
        ? `${LABOR_RELATION_LABELS.ITEM} N° ${info.itemNumber}`
        : LABOR_RELATION_LABELS.ITEM;
    case 'EVENTUAL':
      return info.eventualMonths !== null
        ? `${LABOR_RELATION_LABELS.EVENTUAL} · ${info.eventualMonths} mes(es)`
        : LABOR_RELATION_LABELS.EVENTUAL;
    case 'CONTRATO':
      return info.contractRelationType
        ? `${LABOR_RELATION_LABELS.CONTRATO} · ${CONTRACT_RELATION_LABELS[info.contractRelationType]}`
        : LABOR_RELATION_LABELS.CONTRATO;
    default:
      return 'Sin registrar';
  }
}
