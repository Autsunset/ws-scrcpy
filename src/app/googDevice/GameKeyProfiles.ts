import type Size from '../Size';

export interface GamePoint {
    x: number;
    y: number;
}

export const directions = ['up', 'left', 'down', 'right'] as const;
export type GameDirection = (typeof directions)[number];

const directionVectors: Record<GameDirection, GamePoint> = {
    up: { x: 0, y: -1 },
    left: { x: -1, y: 0 },
    down: { x: 0, y: 1 },
    right: { x: 1, y: 0 },
};

export interface GameJoystick extends GamePoint {
    radius: number;
    keys: Record<GameDirection, string>;
    offsets?: Partial<Record<GameDirection, GamePoint>>;
}

export interface GameTap extends GamePoint {
    key: string;
}

export interface GameKeyProfile {
    id: string;
    name: string;
    landscape: boolean;
    joystick?: GameJoystick;
    taps: GameTap[];
}

export const maxGameTaps = 8;
export const maxGameProfiles = 20;
export const defaultJoystick: GameJoystick = {
    x: 0.125,
    y: 0.835,
    radius: 0.07,
    keys: { up: 'KeyW', left: 'KeyA', down: 'KeyS', right: 'KeyD' },
};

export const azurLaneProfile: GameKeyProfile = {
    id: 'azur-lane',
    name: '碧蓝航线 · 手动战斗',
    landscape: true,
    joystick: { ...defaultJoystick, x: 0.105551, y: 0.801113 },
    taps: [
        { key: 'KeyJ', x: 0.696638, y: 0.8637 },
        { key: 'KeyK', x: 0.81079, y: 0.8637 },
        { key: 'KeyL', x: 0.924941, y: 0.8637 },
        { key: 'KeyH', x: 0.580141, y: 0.862309 },
        { key: 'Backquote', x: 0.070367, y: 0.065369 },
        { key: 'KeyP', x: 0.971071, y: 0.059805 },
    ],
};

export function getJoystickOffset(joystick: GameJoystick, direction: GameDirection): GamePoint {
    const vector = directionVectors[direction];
    return joystick.offsets?.[direction] ?? { x: vector.x * joystick.radius, y: vector.y * joystick.radius };
}

export function joystickTarget(center: GamePoint, offset: GamePoint, size: Size): GamePoint {
    const shortSide = Math.min(size.width, size.height);
    return {
        x: Math.max(0, Math.min(1, center.x + (offset.x * shortSide) / size.width)),
        y: Math.max(0, Math.min(1, center.y + (offset.y * shortSide) / size.height)),
    };
}

export function isGameKey(code: unknown): code is string {
    return (
        typeof code === 'string' &&
        /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Arrow(Up|Down|Left|Right)|Space|Backquote|Minus|Equal|Bracket(Left|Right)|Comma|Period|Slash|Semicolon|Quote)$/.test(
            code,
        )
    );
}

export function gameKeyLabel(code: string): string {
    if (!code) {
        return '未设置';
    }
    if (code === 'Backquote') {
        return '~';
    }
    return code
        .replace(/^Key|^Digit/, '')
        .replace(/^Arrow/, '方向 ')
        .replace(/^Numpad/, '小键盘 ');
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object';
}

function isUnit(value: unknown): value is number {
    return typeof value === 'number' && value >= 0 && value <= 1;
}

function isGamePoint(value: unknown): value is GamePoint & Record<string, unknown> {
    return isRecord(value) && isUnit(value.x) && isUnit(value.y);
}

function isCustomProfile(value: unknown): value is GameKeyProfile {
    if (
        !isRecord(value) ||
        typeof value.id !== 'string' ||
        !value.id.startsWith('custom-') ||
        typeof value.name !== 'string' ||
        !value.name.trim() ||
        value.name.length > 48 ||
        typeof value.landscape !== 'boolean' ||
        !Array.isArray(value.taps) ||
        value.taps.length > maxGameTaps
    ) {
        return false;
    }
    const keys: string[] = [];
    for (const tap of value.taps) {
        if (!isGamePoint(tap) || (tap.key !== '' && !isGameKey(tap.key))) {
            return false;
        }
        if (tap.key) {
            keys.push(tap.key);
        }
    }
    const joystick = value.joystick;
    if (joystick !== undefined) {
        if (
            !isGamePoint(joystick) ||
            !isUnit(joystick.radius) ||
            joystick.radius < 0.02 ||
            joystick.radius > 0.25 ||
            !isRecord(joystick.keys)
        ) {
            return false;
        }
        const offsets = joystick.offsets;
        if (offsets !== undefined && !isRecord(offsets)) {
            return false;
        }
        for (const direction of directions) {
            const key = joystick.keys[direction];
            if (key !== '' && !isGameKey(key)) {
                return false;
            }
            if (key) {
                keys.push(key);
            }
            const offset = offsets?.[direction];
            if (
                offset !== undefined &&
                (!isRecord(offset) || !Number.isFinite(offset.x) || !Number.isFinite(offset.y))
            ) {
                return false;
            }
        }
    }
    return new Set(keys).size === keys.length;
}

export function readGameProfiles(key: string): { profiles: GameKeyProfile[]; activeId: string } {
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (isRecord(saved) && Array.isArray(saved.profiles)) {
            const ids = new Set<string>();
            const profiles = saved.profiles.filter((profile): profile is GameKeyProfile => {
                if (!isCustomProfile(profile) || ids.has(profile.id)) {
                    return false;
                }
                ids.add(profile.id);
                return true;
            });
            return {
                profiles: profiles.slice(0, maxGameProfiles),
                activeId: typeof saved.activeId === 'string' ? saved.activeId : azurLaneProfile.id,
            };
        }
    } catch {
        return { profiles: [], activeId: azurLaneProfile.id };
    }
    return { profiles: [], activeId: azurLaneProfile.id };
}
