import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { JURISDICTION_RULES } from '@knowthankyew/policy-packs/tenancy';
import type { JurisdictionRules } from '../../src/contracts';
import { RuleEvaluationEngine } from '../../src/core';

const __dirname = dirname(fileURLToPath(import.meta.url));
const POLICIES_DIR = resolve(__dirname, '../../policies/jurisdictions');

const POLICY_PACK_FILES: Record<string, string> = {
  FED: 'federal.json',
  CA: 'CA.json',
  NY: 'NY.json',
  TX: 'TX.json',
  FL: 'FL.json',
  IL: 'IL.json',
};

describe('Statute Verification Suite', () => {
  const engine = new RuleEvaluationEngine();
  const requiredJurisdictions = ['FED', 'CA', 'NY', 'TX', 'FL', 'IL'] as const;

  it.each(requiredJurisdictions)(
    'verifies %s statute data integrity, exact citations, rule IDs, and URLs against source policy pack',
    (jur) => {
      const policyPackPath = resolve(POLICIES_DIR, POLICY_PACK_FILES[jur]);
      const sourcePolicyPack = JSON.parse(readFileSync(policyPackPath, 'utf-8')) as JurisdictionRules;
      const packagePolicyPack = JURISDICTION_RULES[jur];
      const data = engine.getJurisdictionRules(jur);

      expect(data).not.toBeNull();
      expect(packagePolicyPack).toBeDefined();

      // Exact top-level parity against canonical JSON policy pack and @knowthankyew/policy-packs/tenancy
      expect(data!.jurisdiction.toUpperCase()).toBe(jur);
      expect(data!.jurisdiction).toBe(sourcePolicyPack.jurisdiction);
      expect(data!.jurisdictionName).toBe(sourcePolicyPack.jurisdictionName);
      expect(data!.statuteVersion).toBe(sourcePolicyPack.statuteVersion);
      expect(data!.lastAudited).toBe(sourcePolicyPack.lastAudited);
      expect(data!.officialSourceUrl).toBe(sourcePolicyPack.officialSourceUrl);
      expect(data!.rules.length).toBe(sourcePolicyPack.rules.length);
      expect(data!.rules.map((r) => r.id)).toEqual(sourcePolicyPack.rules.map((r) => r.id));
      expect(data).toEqual(sourcePolicyPack);
      expect(data).toEqual(packagePolicyPack);

      for (let i = 0; i < data!.rules.length; i++) {
        const rule = data!.rules[i];
        const sourceRule = sourcePolicyPack.rules[i];

        // 1. Exact ID, name, category, and severity parity
        expect(rule.id).toBe(sourceRule.id);
        expect(rule.id.startsWith(`${jur}-`)).toBe(true);
        expect(rule.name).toBe(sourceRule.name);
        expect(rule.category).toBe(sourceRule.category);
        expect(rule.severity).toBe(sourceRule.severity);

        // 2. Exact statutory citation and legal citation marker
        expect(rule.statuteCitation).toBe(sourceRule.statuteCitation);
        expect(/(?:§|ILCS|U\.S\.C\.|Stat\.|Code|Gen\.\s*Oblig\.|Real\s*Prop\.)/.test(rule.statuteCitation)).toBe(true);

        // 3. Exact summary and official URL
        expect(rule.statuteSummary).toBe(sourceRule.statuteSummary);
        expect(rule.officialUrl).toBe(sourceRule.officialUrl);
        expect(rule.officialUrl.startsWith('http')).toBe(true);

        // 4. Exact trigger patterns that compile as valid regex
        expect(rule.triggerPatterns).toEqual(sourceRule.triggerPatterns);
        expect(rule.triggerPatterns.length).toBeGreaterThan(0);
        for (const pattern of rule.triggerPatterns) {
          expect(() => new RegExp(pattern)).not.toThrow();
        }

        // 5. Exact dispute template
        expect(rule.disputeTemplate).toBe(sourceRule.disputeTemplate);
        expect(rule.disputeTemplate.length).toBeGreaterThan(0);
      }
    }
  );
});
