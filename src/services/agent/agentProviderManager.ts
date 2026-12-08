import { AITestProvider } from '../../types/agent';
import { GeminiProvider } from './geminiProvider';
import { RuleBasedCompositeAgentProvider } from './ruleBasedCompositeProvider';
import { isGeminiConfigured } from '../../config/aiConfig';

export class AgentProviderManager {
  private static providers: Map<string, AITestProvider> = new Map();
  private static activeProviderName: string = 'Gemini Multimodal AI Test Agent';

  static {
    const gemini = new GeminiProvider();
    const ruleBased = new RuleBasedCompositeAgentProvider();
    this.registerProvider(gemini);
    this.registerProvider(ruleBased);

    if (isGeminiConfigured()) {
      this.activeProviderName = gemini.name;
    } else {
      this.activeProviderName = gemini.name; // Keep Gemini as primary declared provider so system reports GEMINI UNAVAILABLE if key missing
    }
  }

  static registerProvider(provider: AITestProvider): void {
    this.providers.set(provider.name, provider);
  }

  static getProvider(name?: string): AITestProvider | undefined {
    const targetName = name || this.activeProviderName;
    return this.providers.get(targetName);
  }

  static getActiveProvider(): AITestProvider {
    const provider = this.providers.get(this.activeProviderName);
    if (!provider) {
      const fallback = new GeminiProvider();
      this.registerProvider(fallback);
      return fallback;
    }
    return provider;
  }

  static setActiveProvider(name: string): boolean {
    if (this.providers.has(name)) {
      this.activeProviderName = name;
      return true;
    }
    return false;
  }

  static listProviders(): { name: string; type: string; available: boolean }[] {
    return Array.from(this.providers.values()).map((p) => ({
      name: p.name,
      type: p.providerType,
      available: p.providerType === 'GEMINI' ? isGeminiConfigured() : true,
    }));
  }
}
