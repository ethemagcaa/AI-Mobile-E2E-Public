import React, { useState, useEffect } from 'react';
import {
  Smartphone,
  Tablet,
  Maximize2,
  Minimize2,
  Columns,
} from 'lucide-react';
import { Device } from '../../types/device';
import { DeviceProfile, PostureType } from '../../types/emulatorCatalog';
import { EmulatorCatalogService } from '../../services/emulatorCatalogService';

interface DeviceFrameWrapperProps {
  device: Device | null;
  activeProfile?: DeviceProfile | null;
  currentPosture?: PostureType;
  onPostureChange?: (posture: PostureType) => void;
  viewportRef: React.RefObject<any>;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  onMouseUp: (e: React.MouseEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
}

export const DeviceFrameWrapper: React.FC<DeviceFrameWrapperProps> = ({
  device,
  activeProfile: propProfile,
  currentPosture: propPosture,
  onPostureChange,
  viewportRef,
  onMouseDown,
  onMouseUp,
  children,
}) => {
  const [profile, setProfile] = useState<DeviceProfile | null>(propProfile || null);
  const [posture, setPosture] = useState<PostureType>(propPosture || 'unfolded');
  const [isChangingPosture, setIsChangingPosture] = useState<boolean>(false);

  useEffect(() => {
    if (propProfile) {
      setProfile(propProfile);
    } else if (device) {
      const matched = EmulatorCatalogService.getProfileForDevice(device);
      setProfile(matched);
      if (matched?.isFoldable && !propPosture) {
        setPosture('unfolded');
      }
    }
  }, [device, propProfile]);

  useEffect(() => {
    if (propPosture) {
      setPosture(propPosture);
    }
  }, [propPosture]);

  const handleSelectPosture = async (newPosture: PostureType) => {
    setPosture(newPosture);
    if (onPostureChange) {
      onPostureChange(newPosture);
    }

    if (device?.id) {
      setIsChangingPosture(true);
      try {
        await EmulatorCatalogService.setPosture(device.id, newPosture);
      } catch (e) {
        console.warn('[DeviceFrameWrapper] Posture change warning:', e);
      } finally {
        setIsChangingPosture(false);
      }
    }
  };

  // Determine frame styling and aspect ratio based on profile and posture
  const frameType = profile?.frameType || 'rounded_phone';
  const isFoldable = profile?.deviceFormFactor === 'foldable' || profile?.isFoldable;
  const isFlip = profile?.deviceFormFactor === 'flip';
  const isTablet = profile?.deviceFormFactor === 'tablet';

  // Calculate aspect ratio string for the container
  let containerAspect = 'aspect-[9/19.5]';
  let frameCornerRadius = 'rounded-[3.2rem]';
  let screenCornerRadius = 'rounded-[2.4rem]';
  let maxFrameWidth = 'max-w-[420px]';

  if (frameType === 'squared_phone') {
    // Samsung Ultra (Squared corners, 19.5:9)
    containerAspect = 'aspect-[1440/3120]';
    frameCornerRadius = 'rounded-[1.4rem]';
    screenCornerRadius = 'rounded-[0.8rem]';
    maxFrameWidth = 'max-w-[420px]';
  } else if (frameType === 'foldable_dual') {
    if (posture === 'unfolded') {
      // Wide inner display (~21.6:18, near-square)
      containerAspect = 'aspect-[1812/2176]';
      frameCornerRadius = 'rounded-[1.8rem]';
      screenCornerRadius = 'rounded-[1.2rem]';
      maxFrameWidth = 'max-w-[660px]';
    } else if (posture === 'folded') {
      // Narrow outer cover screen (9:23)
      containerAspect = 'aspect-[904/2316]';
      frameCornerRadius = 'rounded-[2.2rem]';
      screenCornerRadius = 'rounded-[1.6rem]';
      maxFrameWidth = 'max-w-[340px]';
    } else {
      // Half-folded (Flex Mode)
      containerAspect = 'aspect-[1812/2176]';
      frameCornerRadius = 'rounded-[1.8rem]';
      screenCornerRadius = 'rounded-[1.2rem]';
      maxFrameWidth = 'max-w-[620px]';
    }
  } else if (frameType === 'flip_vertical') {
    if (posture === 'folded') {
      containerAspect = 'aspect-[1/1]';
      frameCornerRadius = 'rounded-[2rem]';
      screenCornerRadius = 'rounded-[1.4rem]';
      maxFrameWidth = 'max-w-[360px]';
    } else {
      containerAspect = 'aspect-[1080/2640]';
      frameCornerRadius = 'rounded-[2.6rem]';
      screenCornerRadius = 'rounded-[2rem]';
      maxFrameWidth = 'max-w-[360px]';
    }
  } else if (frameType === 'tablet_landscape') {
    containerAspect = 'aspect-[16/10]';
    frameCornerRadius = 'rounded-[1.8rem]';
    screenCornerRadius = 'rounded-[1.1rem]';
    maxFrameWidth = 'max-w-[820px]';
  } else {
    // Standard rounded phone (A54, Pixel 8, Xiaomi 14)
    containerAspect = 'aspect-[9/19.5]';
    frameCornerRadius = 'rounded-[3rem]';
    screenCornerRadius = 'rounded-[2.2rem]';
    maxFrameWidth = 'max-w-[400px]';
  }

  return (
    <div className="flex flex-col items-center justify-center w-full h-full space-y-2 select-none">
      {/* Device Info & Posture Controls Header */}
      {profile && (
        <div className="flex items-center justify-between gap-3 px-4 py-1.5 rounded-full dark:bg-[#161a22]/80 bg-white/80 border dark:border-[#303c4a]/60 border-slate-200/80 backdrop-blur-md shadow-sm text-xs z-20">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
              {isTablet ? <Tablet size={13} className="text-teal-400" /> : <Smartphone size={13} className="text-teal-400" />}
              {profile.marketingName}
            </span>
            <span className="text-[10px] text-slate-400 dark:text-[#8a95a5] font-mono">
              • {profile.resolution.width}x{profile.resolution.height}
            </span>
            <span
              className={`text-[9px] px-1.5 py-0.2 rounded font-bold uppercase ${
                profile.fidelityLevel === 'official'
                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                  : profile.fidelityLevel === 'functional_foldable'
                  ? 'bg-purple-500/15 text-purple-300 border border-purple-500/30'
                  : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
              }`}
            >
              {profile.fidelityLevel === 'official'
                ? 'Resmi AVD'
                : profile.fidelityLevel === 'functional_foldable'
                ? 'Foldable Motor'
                : 'Donanım Yaklaşımı'}
            </span>
          </div>

          {/* Interactive Foldable Posture Selector */}
          {(isFoldable || isFlip) && (
            <div className="flex items-center gap-1 bg-black/30 p-0.5 rounded-lg border border-slate-700/50">
              <button
                type="button"
                onClick={() => handleSelectPosture('unfolded')}
                disabled={isChangingPosture}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all flex items-center gap-1 cursor-pointer ${
                  posture === 'unfolded'
                    ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Geniş İç Ekranı Aç (Unfolded)"
              >
                <Maximize2 size={11} />
                <span>Açık ({isFoldable ? '7.6"' : '6.7"'})</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectPosture('half_folded')}
                disabled={isChangingPosture}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all flex items-center gap-1 cursor-pointer ${
                  posture === 'half_folded'
                    ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Yarı Katlı Pozisyon (Flex Mode 90°)"
              >
                <Columns size={11} />
                <span>Flex (90°)</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectPosture('folded')}
                disabled={isChangingPosture}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all flex items-center gap-1 cursor-pointer ${
                  posture === 'folded'
                    ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Kapak Ekranına Katla (Folded 0°)"
              >
                <Minimize2 size={11} />
                <span>Katlı (Kapak)</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Outer Device Chassis with Model-Specific Hardware Features */}
      <div
        className={`relative flex items-center justify-center h-[calc(100vh-270px)] max-h-[790px] w-full ${maxFrameWidth} ${containerAspect} transition-all duration-300 ease-in-out`}
      >
        <div
          className={`relative w-full h-full bg-[#141820] ${frameCornerRadius} p-3 shadow-[0_0_70px_rgba(0,0,0,0.85)] border-[5px] ${
            frameType === 'squared_phone'
              ? 'border-[#2d3440] shadow-[0_0_40px_rgba(0,0,0,0.9)]'
              : frameType === 'foldable_dual'
              ? 'border-[#232936] ring-1 ring-[#66fcf1]/10'
              : 'border-[#1e2430]'
          } flex flex-col transition-all duration-300 overflow-hidden`}
        >
          {/* FOLDABLE: Left Hinge Spine on Folded State */}
          {frameType === 'foldable_dual' && posture === 'folded' && (
            <div className="absolute top-0 bottom-0 left-0 w-3 bg-gradient-to-r from-slate-600 via-slate-400 to-slate-800 border-r border-black shadow-inner z-30" />
          )}

          {/* FOLDABLE: Subtle Center Crease / Hinge on Unfolded State */}
          {frameType === 'foldable_dual' && posture === 'unfolded' && (
            <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[2px] bg-gradient-to-b from-transparent via-cyan-500/20 to-transparent pointer-events-none z-30 shadow-[0_0_10px_rgba(102,252,241,0.2)]" />
          )}

          {/* FOLDABLE: Flex Mode 3D Split Guide */}
          {frameType === 'foldable_dual' && posture === 'half_folded' && (
            <div className="absolute top-1/2 left-0 right-0 h-[3px] -translate-y-1/2 bg-gradient-to-r from-transparent via-teal-400/40 to-transparent pointer-events-none z-30 shadow-[0_0_12px_rgba(102,252,241,0.3)]" />
          )}

          {/* CAMERA CUTOUTS */}
          {frameType === 'squared_phone' && (
            /* Samsung S24 Ultra Tiny Center Punch Hole */
            <div className="absolute top-3.5 left-1/2 -translate-x-1/2 w-3 h-3 bg-black rounded-full border border-gray-800 z-30 shadow-inner flex items-center justify-center pointer-events-none">
              <div className="w-1 h-1 bg-cyan-900/60 rounded-full" />
            </div>
          )}

          {frameType === 'rounded_phone' && (
            /* Standard Central Camera Punch Hole */
            <div className="absolute top-3.5 left-1/2 -translate-x-1/2 w-3.5 h-3.5 bg-black rounded-full border border-gray-700/80 z-30 shadow-inner flex items-center justify-center pointer-events-none">
              <div className="w-1 h-1 bg-[#253245] rounded-full" />
            </div>
          )}

          {frameType === 'tablet_landscape' && (
            /* Tablet Center Top Bezel Camera */
            <div className="absolute top-1.5 left-1/2 -translate-x-1/2 w-2.5 h-2.5 bg-black rounded-full border border-gray-700 z-30 pointer-events-none flex items-center justify-center">
              <div className="w-0.5 h-0.5 bg-emerald-500/50 rounded-full" />
            </div>
          )}

          {frameType === 'foldable_dual' && posture === 'unfolded' && (
            /* Inner Right Corner Under-Display Camera Indicator */
            <div className="absolute top-3 right-6 w-3 h-3 bg-black/40 rounded-full border border-gray-700/40 z-30 pointer-events-none" />
          )}

          {/* SCREEN VIEWPORT SURFACE */}
          <div
            ref={viewportRef}
            className={`relative w-full h-full bg-black ${screenCornerRadius} overflow-hidden flex items-center justify-center cursor-crosshair`}
            onMouseDown={onMouseDown}
            onMouseUp={onMouseUp}
          >
            {children}
          </div>

          {/* S24 Ultra Bottom S-Pen Slot Indicator */}
          {frameType === 'squared_phone' && (
            <div className="absolute bottom-1 right-5 w-4 h-0.5 bg-slate-700/60 rounded pointer-events-none" />
          )}
        </div>
      </div>
    </div>
  );
};
