import '../../../style/gamekeys.css';
import Size from '../../Size';
import { GameKeyInput } from '../GameKeyInput';
import {
    azurLaneProfile,
    defaultJoystick,
    directions,
    gameKeyLabel,
    GameKeyProfile,
    GamePoint,
    getJoystickOffset,
    isGameKey,
    joystickTarget,
    maxGameProfiles,
    maxGameTaps,
    readGameProfiles,
} from '../GameKeyProfiles';

const directionLabels = { up: '上', left: '左', down: '下', right: '右' };

function createElement<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
}

function createButton(text: string, action: () => void): HTMLButtonElement {
    const button = createElement('button', text);
    button.type = 'button';
    button.onclick = action;
    return button;
}

export class GameKeySettings {
    public readonly element = createElement('details');
    private readonly form = createElement('div');
    private readonly status = createElement('p');
    private readonly layer = createElement('div');
    private readonly plane = createElement('div');
    private readonly guidance = createElement('div');
    private readonly hint = createElement('span');
    private readonly resize: ResizeObserver;
    private readonly profiles: GameKeyProfile[];
    private profile: GameKeyProfile;
    private size?: Size;
    private connected = false;
    private preview = false;
    private placement?: { label: string; update: (point: GamePoint, size: Size) => void };
    private readonly storageKey: string;

    constructor(
        udid: string,
        private readonly viewport: HTMLElement,
        private readonly input: GameKeyInput,
        private readonly setSettingsOpen: (open: boolean) => void,
    ) {
        this.storageKey = `ws_scrcpy::game_keys::${udid}`;
        const { profiles, activeId } = readGameProfiles(this.storageKey);
        this.profiles = profiles;
        this.profile = profiles.find(({ id }) => id === activeId) ?? azurLaneProfile;
        this.input.setProfile(this.profile);

        this.element.className = 'game-key-settings';
        this.status.setAttribute('role', 'status');
        this.element.append(createElement('summary', '游戏键位'), this.form, this.status);
        this.layer.className = 'game-key-layer';
        this.plane.className = 'game-key-plane';
        this.guidance.className = 'game-key-guidance';
        this.guidance.setAttribute('role', 'status');
        this.guidance.append(
            this.hint,
            createButton('取消', () => this.endPlacement(true)),
        );
        this.layer.append(this.plane, this.guidance);
        this.viewport.append(this.layer);
        this.plane.onclick = this.onPlace;
        this.resize = new ResizeObserver(this.layoutPlane);
        this.resize.observe(this.viewport);
        this.render();
    }

    public setConnected(connected: boolean): void {
        this.connected = connected;
        if (!connected) {
            this.endPlacement(false);
        }
        this.renderPlane();
    }

    public setScreenSize(size: Size): void {
        this.size = size;
        if (this.profile.landscape && size.height >= size.width) {
            this.endPlacement(false);
        }
        this.layoutPlane();
        this.renderPlane();
    }

    private render(): void {
        const readOnly = this.profile === azurLaneProfile;
        const profiles = createElement('select');
        profiles.setAttribute('aria-label', '游戏键位方案');
        for (const profile of [azurLaneProfile, ...this.profiles]) {
            const option = createElement('option', profile.name);
            option.value = profile.id;
            profiles.append(option);
        }
        profiles.value = this.profile.id;
        profiles.onchange = () => this.select(this.profiles.find(({ id }) => id === profiles.value) ?? azurLaneProfile);
        const newProfile = createButton('新建', () => this.createProfile(false));
        const copy = createButton('复制方案', () => this.createProfile(true));
        newProfile.disabled = copy.disabled = this.profiles.length >= maxGameProfiles;
        const toolbar = createElement('div');
        toolbar.className = 'game-key-row';
        toolbar.append(profiles, newProfile, copy);
        const preview = this.checkbox('显示触点', this.preview, (checked) => {
            this.preview = checked;
            this.renderPlane();
        });
        this.form.replaceChildren(toolbar, preview);

        if (readOnly) {
            this.form.append(
                createElement('p', '横屏战斗：WASD 移动，J / K / L 放技能，H 呼叫潜艇，~ 切换自律，P 暂停。'),
            );
            this.renderPlane();
            return;
        }
        const name = createElement('input');
        name.value = this.profile.name;
        name.maxLength = 48;
        name.setAttribute('aria-label', '方案名称');
        name.onchange = () => {
            this.profile.name = name.value.trim() || this.profile.name;
            name.value = this.profile.name;
            profiles.selectedOptions[0].textContent = this.profile.name;
            this.save();
        };
        this.form.append(
            name,
            this.checkbox('仅横屏启用', this.profile.landscape, (checked) => {
                this.profile.landscape = checked;
                this.save();
                this.renderPlane();
            }),
        );
        const joystick = this.profile.joystick;
        if (joystick) {
            const movement = createElement('fieldset');
            movement.append(
                createElement('legend', '移动摇杆'),
                createElement('p', '先定位摇杆中心，再分别定位四个方向的终点。移动中心时，四个终点一起移动。'),
                createButton('定位中心', () => this.placePoint(joystick, '摇杆中心')),
            );
            for (const direction of directions) {
                const label = directionLabels[direction];
                const row = createElement('div');
                row.className = 'game-key-row';
                row.append(
                    this.keyField(
                        label,
                        () => joystick.keys[direction],
                        (code) => {
                            joystick.keys[direction] = code;
                        },
                    ),
                    createButton(`定位${label}方向`, () =>
                        this.startPlacement(`${label}方向`, (point, size) => {
                            const shortSide = Math.min(size.width, size.height);
                            joystick.offsets ??= {};
                            joystick.offsets[direction] = {
                                x: ((point.x - joystick.x) * size.width) / shortSide,
                                y: ((point.y - joystick.y) * size.height) / shortSide,
                            };
                        }),
                    ),
                );
                movement.append(row);
            }
            movement.append(
                createButton('移除摇杆', () => {
                    delete this.profile.joystick;
                    this.save();
                    this.render();
                }),
            );
            this.form.append(movement);
        } else {
            this.form.append(
                createButton('添加摇杆', () => {
                    const keys = { ...defaultJoystick.keys };
                    for (const direction of directions) {
                        if (this.profile.taps.some(({ key }) => key === keys[direction])) {
                            keys[direction] = '';
                        }
                    }
                    this.profile.joystick = { ...defaultJoystick, keys };
                    this.save();
                    this.render();
                }),
            );
        }
        const taps = createElement('fieldset');
        taps.append(createElement('legend', '点击触点'));
        this.profile.taps.forEach((tap, index) => {
            const label = `触点 ${index + 1}`;
            const row = createElement('div');
            row.className = 'game-key-row';
            row.append(
                this.keyField(
                    label,
                    () => tap.key,
                    (code) => (tap.key = code),
                ),
                createButton('定位', () => this.placePoint(tap, label)),
                createButton('移除', () => {
                    this.profile.taps.splice(index, 1);
                    this.save();
                    this.render();
                }),
            );
            taps.append(row);
        });
        const add = createButton('添加触点', () => {
            this.profile.taps.push({ key: '', x: 0.5, y: 0.5 });
            this.save();
            this.render();
        });
        add.disabled = this.profile.taps.length >= maxGameTaps;
        taps.append(add);
        this.form.append(
            taps,
            createButton('删除方案', () => {
                if (window.confirm(`删除「${this.profile.name}」？`)) {
                    this.profiles.splice(this.profiles.indexOf(this.profile), 1);
                    this.select(azurLaneProfile);
                }
            }),
            createElement('p', '点击键位框后按新键，退格清空。点击「定位」后在投屏画面上选择位置。'),
        );
        this.renderPlane();
    }

    private checkbox(text: string, checked: boolean, onChange: (checked: boolean) => void): HTMLLabelElement {
        const label = createElement('label', text);
        const input = createElement('input');
        input.type = 'checkbox';
        input.checked = checked;
        input.onchange = () => onChange(input.checked);
        label.prepend(input);
        return label;
    }

    private keyField(label: string, getKey: () => string, setKey: (code: string) => void): HTMLLabelElement {
        const wrapper = createElement('label', label);
        const field = createElement('input');
        field.readOnly = true;
        field.value = gameKeyLabel(getKey());
        field.setAttribute('aria-label', `${label}键位`);
        field.onkeydown = (event) => {
            if (['Tab', 'Escape', 'F8'].includes(event.code) || event.ctrlKey || event.metaKey || event.altKey) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat || event.isComposing) {
                return;
            }
            const code = event.code === 'Backspace' ? '' : event.code;
            const keys = [
                ...this.profile.taps.map((tap) => tap.key),
                ...Object.values(this.profile.joystick?.keys ?? {}),
            ];
            if (code && !isGameKey(code)) {
                this.status.textContent = '请使用字母、数字、方向键、常用标点或空格。';
                return;
            }
            if (code && code !== getKey() && keys.includes(code)) {
                this.status.textContent = '该键已经绑定到本方案中的其他操作。';
                return;
            }
            setKey(code);
            field.value = gameKeyLabel(code);
            this.save();
            this.renderPlane();
        };
        wrapper.append(field);
        return wrapper;
    }

    private createProfile(copy: boolean): void {
        let suffix = Date.now();
        while (this.profiles.some(({ id }) => id === `custom-${suffix}`)) {
            suffix++;
        }
        const profile: GameKeyProfile = {
            id: `custom-${suffix}`,
            name: copy ? `${this.profile.name.slice(0, 43)}（副本）` : `自定义方案 ${this.profiles.length + 1}`,
            landscape: copy && this.profile.landscape,
            taps: copy ? this.profile.taps.map((tap) => ({ ...tap })) : [],
        };
        if (copy && this.profile.joystick) {
            const { offsets, keys } = this.profile.joystick;
            profile.joystick = { ...this.profile.joystick, keys: { ...keys }, offsets: { ...offsets } };
        }
        this.profiles.push(profile);
        this.select(profile);
    }

    private select(profile: GameKeyProfile): void {
        this.profile = profile;
        this.save();
        this.render();
    }

    private save(): void {
        this.input.setProfile(this.profile);
        this.status.textContent = '';
        try {
            localStorage.setItem(
                this.storageKey,
                JSON.stringify({ profiles: this.profiles, activeId: this.profile.id }),
            );
        } catch {
            this.status.textContent = '浏览器未允许保存；设置只在本次打开时有效。';
        }
    }

    private placePoint(point: GamePoint, label: string): void {
        this.startPlacement(label, (target) => {
            point.x = target.x;
            point.y = target.y;
        });
    }

    private startPlacement(label: string, update: (point: GamePoint, size: Size) => void): void {
        if (!this.connected || !this.size?.width || !this.size.height) {
            this.status.textContent = '请等待投屏连接后再定位。';
            return;
        }
        if (this.profile.landscape && this.size.height >= this.size.width) {
            this.status.textContent = '请先切换到横屏画面。';
            return;
        }
        this.placement = { label, update };
        this.input.setEditing(true);
        this.setSettingsOpen(false);
        this.renderPlane();
        this.guidance.querySelector('button')?.focus({ preventScroll: true });
    }

    private endPlacement(reopen: boolean): void {
        if (!this.placement) {
            return;
        }
        this.placement = undefined;
        this.input.setEditing(false);
        this.renderPlane();
        if (reopen) {
            this.setSettingsOpen(true);
            this.element.querySelector('summary')?.focus({ preventScroll: true });
        }
    }

    private onPlace = (event: MouseEvent): void => {
        if (!this.placement || !this.size) {
            return;
        }
        const bounds = this.plane.getBoundingClientRect();
        if (!bounds.width || !bounds.height) {
            return;
        }
        const asRatio = (position: number) => Math.max(0, Math.min(1, position));
        this.placement.update(
            {
                x: asRatio((event.clientX - bounds.left) / bounds.width),
                y: asRatio((event.clientY - bounds.top) / bounds.height),
            },
            this.size,
        );
        this.save();
        this.endPlacement(true);
    };

    private layoutPlane = (): void => {
        if (!this.size) {
            return;
        }
        const ratio = Math.min(
            this.viewport.clientWidth / this.size.width,
            this.viewport.clientHeight / this.size.height,
        );
        this.plane.style.width = `${this.size.width * ratio}px`;
        this.plane.style.height = `${this.size.height * ratio}px`;
    };

    private renderPlane(): void {
        const available = !!this.size && (!this.profile.landscape || this.size.width > this.size.height);
        this.layer.hidden = !this.connected || !available || (!this.preview && !this.placement);
        this.layer.classList.toggle('game-key-placing', !!this.placement);
        this.guidance.hidden = !this.placement;
        this.plane.replaceChildren();
        if (this.layer.hidden) {
            return;
        }
        if (this.placement) {
            this.hint.textContent = `在画面上点击「${this.placement.label}」的位置`;
        }
        const marker = (point: GamePoint, label: string, center = false) => {
            const chip = createElement('span', label);
            chip.classList.toggle('game-key-center', center);
            chip.style.left = `${point.x * 100}%`;
            chip.style.top = `${point.y * 100}%`;
            this.plane.append(chip);
        };
        const joystick = this.profile.joystick;
        if (joystick && this.size) {
            marker(joystick, '', true);
            for (const direction of directions) {
                marker(
                    joystickTarget(joystick, getJoystickOffset(joystick, direction), this.size),
                    joystick.keys[direction] ? gameKeyLabel(joystick.keys[direction]) : directionLabels[direction],
                );
            }
        }
        this.profile.taps.forEach((tap, index) => marker(tap, tap.key ? gameKeyLabel(tap.key) : `触点 ${index + 1}`));
    }

    public dispose(): void {
        this.resize.disconnect();
        this.layer.remove();
    }
}
