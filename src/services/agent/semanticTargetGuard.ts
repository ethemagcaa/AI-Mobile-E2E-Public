import { normalizeTurkishText } from '../excelService';

export interface SemanticGuardResult {
  allowed: boolean;
  reason?: string;
  conflictingEntity?: { requested: string; proposed: string };
}

export class SemanticTargetGuard {
  // Sibling entity clusters where members are mutually exclusive distinct entities (functional UI opposites)
  private static readonly MUTUALLY_EXCLUSIVE_CLUSTERS: string[][] = [
    ['giris', 'cikis', 'login', 'logout'],
    ['ac', 'kapat', 'open', 'close'],
    ['evet', 'hayir', 'iptal', 'vazgec', 'onayla', 'reddet'],
    ['yukle', 'ode', 'satin al'],
    ['kaydet', 'sil', 'save', 'delete'],
  ];

  /**
   * Validates whether an action proposed by AI or a resolver matches the requested test target
   * without accidentally tapping a distinct sibling entity (e.g. tapping Standard Plan when Express Plan was requested).
   */
  static validateProposal(requestedTarget: string, proposedTarget: string): SemanticGuardResult {
    const normReq = normalizeTurkishText(requestedTarget).trim();
    const normProp = normalizeTurkishText(proposedTarget).trim();

    if (!normReq || !normProp) {
      return { allowed: true };
    }

    // Exact match is always allowed
    if (normReq === normProp) {
      return { allowed: true };
    }

    const reqTokens = normReq.split(/[-/,\s]+/).filter((t) => t.length >= 2);
    const propTokens = normProp.split(/[-/,\s]+/).filter((t) => t.length >= 2);

    for (const cluster of this.MUTUALLY_EXCLUSIVE_CLUSTERS) {
      const reqMembers = cluster.filter((m) => reqTokens.some((tok) => tok === m || tok.includes(m)));
      const propMembers = cluster.filter((m) => propTokens.some((tok) => tok === m || tok.includes(m)));

      if (reqMembers.length > 0 && propMembers.length > 0) {
        // If both mention entities from this cluster but have no common entity, it is a conflict!
        const hasOverlap = reqMembers.some((rm) => propMembers.includes(rm));
        if (!hasOverlap) {
          return {
            allowed: false,
            reason: `Semantik hedef koruması (SemanticTargetGuard): İstenen hedef ('${requestedTarget}') ile önerilen öğe ('${proposedTarget}') zıt/farklı kardeş varlıklar ('${reqMembers[0]}' vs '${propMembers[0]}'). İstenmeyen kardeş öğe tıklanamaz.`,
            conflictingEntity: { requested: reqMembers[0], proposed: propMembers[0] },
          };
        }
      }
    }

    return { allowed: true };
  }
}
