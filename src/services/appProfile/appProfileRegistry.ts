import { AppProfile, DEFAULT_GENERIC_PROFILE } from '../../types/appProfile';

export class AppProfileRegistry {
  private static profiles: Map<string, AppProfile> = new Map([
    [DEFAULT_GENERIC_PROFILE.profileId, DEFAULT_GENERIC_PROFILE],
  ]);

  private static activeProfileId: string = DEFAULT_GENERIC_PROFILE.profileId;

  public static registerProfile(profile: AppProfile): void {
    this.profiles.set(profile.profileId, profile);
  }

  public static getProfile(profileId: string): AppProfile | undefined {
    return this.profiles.get(profileId);
  }

  public static getProfileForPackage(packageName: string): AppProfile | undefined {
    for (const profile of this.profiles.values()) {
      if (profile.packageName === packageName) {
        return profile;
      }
    }
    return undefined;
  }

  public static getActiveProfile(): AppProfile {
    return this.profiles.get(this.activeProfileId) || DEFAULT_GENERIC_PROFILE;
  }

  public static setActiveProfile(profileId: string): void {
    if (this.profiles.has(profileId)) {
      this.activeProfileId = profileId;
    }
  }

  public static getAllProfiles(): AppProfile[] {
    return Array.from(this.profiles.values());
  }

  public static resetToDefault(): void {
    this.activeProfileId = DEFAULT_GENERIC_PROFILE.profileId;
  }
}
