import { TouchControlMessage } from '../controlMessage/TouchControlMessage';
import MotionEvent from '../MotionEvent';
import Point from '../Point';
import Position from '../Position';
import Size from '../Size';
import {
    azurLaneProfile,
    directions,
    GameDirection,
    GameKeyProfile,
    GamePoint,
    getJoystickOffset,
    joystickTarget,
} from './GameKeyProfiles';

const joystickPointer = 0x10000;

export class GameKeyInput {
    private readonly held = new Set<string>();
    private readonly touches = new Map<number, GamePoint>();
    private profile = azurLaneProfile;
    private size?: Size;
    private enabled = false;
    private connected = false;
    private editing = false;

    constructor(
        private readonly view: HTMLElement,
        private readonly viewport: HTMLElement,
        private readonly send: (message: TouchControlMessage) => void,
    ) {
        view.addEventListener('keydown', this.onKey, true);
        view.addEventListener('keyup', this.onKey, true);
        view.addEventListener('focusout', this.onFocusOut);
        viewport.addEventListener('pointerdown', this.focusView);
        window.addEventListener('blur', this.release);
        document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    public setProfile(profile: GameKeyProfile): void {
        this.release();
        this.profile = profile;
    }

    public setScreenSize(size: Size): void {
        this.size = size;
        this.release();
    }

    public setConnected(connected: boolean): void {
        if (!connected) {
            this.release();
        }
        this.connected = connected;
    }

    public setEnabled(enabled: boolean): void {
        this.enabled = enabled;
        if (!enabled) {
            this.release();
        }
    }

    public setEditing(editing: boolean): void {
        this.editing = editing;
        if (editing) {
            this.release();
        }
    }

    private focusView = (event: PointerEvent): void => {
        if (this.enabled && !this.editing && event.target instanceof HTMLCanvasElement) {
            this.view.focus({ preventScroll: true });
        }
    };

    private onFocusOut = (event: FocusEvent): void => {
        if (event.relatedTarget !== this.view && !this.viewport.contains(event.relatedTarget as Node | null)) {
            this.release();
        }
    };

    private onVisibilityChange = (): void => {
        if (document.hidden) {
            this.release();
        }
    };

    private onKey = (event: KeyboardEvent): void => {
        const { code } = event;
        const keyUp = event.type === 'keyup';
        const size = this.size;
        if (
            !size ||
            !this.connected ||
            !this.enabled ||
            this.editing ||
            (this.profile.landscape && size.width <= size.height)
        ) {
            return;
        }
        if (keyUp ? !this.held.has(code) : event.target !== this.view || event.defaultPrevented) {
            return;
        }
        if (!keyUp && (event.ctrlKey || event.metaKey || event.altKey || event.isComposing)) {
            return;
        }
        const joystick = this.profile.joystick;
        const isDirection = joystick && directions.some((direction) => joystick.keys[direction] === code && code);
        const tapIndex = this.profile.taps.findIndex((tap) => tap.key === code && code);
        if (!isDirection && tapIndex < 0) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (!keyUp && (event.repeat || this.held.has(code))) {
            return;
        }
        if (keyUp) {
            this.held.delete(code);
        } else {
            this.held.add(code);
        }
        if (isDirection) {
            this.updateJoystick(size);
        } else {
            const pointer = joystickPointer + tapIndex + 1;
            if (keyUp) {
                this.lift(pointer);
            } else {
                this.touch(MotionEvent.ACTION_DOWN, pointer, this.profile.taps[tapIndex]);
            }
        }
    };

    private updateJoystick(size: Size): void {
        const joystick = this.profile.joystick;
        if (!joystick) {
            return;
        }
        const pressed = (direction: GameDirection) => this.held.has(joystick.keys[direction]);
        if (!directions.some(pressed)) {
            this.lift(joystickPointer);
            return;
        }
        const axisOffset = (negative: GameDirection, positive: GameDirection): GamePoint | undefined =>
            pressed(negative) === pressed(positive)
                ? undefined
                : getJoystickOffset(joystick, pressed(negative) ? negative : positive);
        const horizontal = axisOffset('left', 'right');
        const vertical = axisOffset('up', 'down');
        const diagonal = horizontal && vertical ? Math.SQRT1_2 : 1;
        const offset = {
            x: ((horizontal?.x ?? 0) + (vertical?.x ?? 0)) * diagonal,
            y: ((horizontal?.y ?? 0) + (vertical?.y ?? 0)) * diagonal,
        };
        const target = joystickTarget(joystick, offset, size);
        const previous = this.touches.get(joystickPointer);
        if (!previous) {
            this.touch(MotionEvent.ACTION_DOWN, joystickPointer, joystick);
        }
        if (target.x !== (previous ?? joystick).x || target.y !== (previous ?? joystick).y) {
            this.touch(MotionEvent.ACTION_MOVE, joystickPointer, target);
        }
    }

    private touch(action: number, pointer: number, point: GamePoint): void {
        const size = this.size;
        if (!size || !size.width || !size.height) {
            return;
        }
        const position = new Position(
            new Point(Math.round(point.x * (size.width - 1)), Math.round(point.y * (size.height - 1))),
            size,
        );
        const up = action === MotionEvent.ACTION_UP;
        this.send(new TouchControlMessage(action, pointer, position, up ? 0 : 1, up ? 0 : MotionEvent.BUTTON_PRIMARY));
        if (up) {
            this.touches.delete(pointer);
        } else {
            this.touches.set(pointer, point);
        }
    }

    private lift(pointer: number): void {
        const point = this.touches.get(pointer);
        if (point) {
            this.touch(MotionEvent.ACTION_UP, pointer, point);
        }
    }

    private release = (): void => {
        for (const pointer of this.touches.keys()) {
            this.lift(pointer);
        }
        this.touches.clear();
        this.held.clear();
    };

    public dispose(): void {
        this.release();
        this.view.removeEventListener('keydown', this.onKey, true);
        this.view.removeEventListener('keyup', this.onKey, true);
        this.view.removeEventListener('focusout', this.onFocusOut);
        this.viewport.removeEventListener('pointerdown', this.focusView);
        window.removeEventListener('blur', this.release);
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
}
