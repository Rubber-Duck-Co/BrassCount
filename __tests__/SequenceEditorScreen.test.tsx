import { AccessibilityInfo, ScrollView } from 'react-native';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { GestureHandlerRootView, State } from 'react-native-gesture-handler';
import {
  fireGestureHandler,
  getByGestureTestId,
} from 'react-native-gesture-handler/jest-utils';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from 'react-test-renderer';

import { SequenceEditorScreen } from '../src/screens/SequenceEditorScreen';
import {
  DrillStorageError,
  DrillStorageService,
  deleteDrillById,
  loadDrillById,
  loadDrills,
  saveDrill,
} from '../src/services/drillStorage';
import {
  MAX_DRILL_NAME_LENGTH,
  MAX_DRILL_STEPS,
  type Drill,
  type DrillInput,
} from '../src/types/drill';
import { isStepPar } from '../src/utils/drill';
import { STEP_DRAG_SETTLE_MS } from '../src/utils/stepDrag';

/**
 * The editor is pushed over the list in the Drills tab's stack in the app. Here it
 * is a tab beside a stand-in for the Drills list: the screen only needs a
 * route to read its params from and something to go back to.
 */
type TestTabParamList = {
  Drills: undefined;
  SequenceEditor: { id?: string };
};

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const Tab = createBottomTabNavigator<TestTabParamList>();

/** Stands in for the Drills list the editor is opened from. */
const Blank = () => null;

const BILL_DRILL: DrillInput = {
  name: 'Bill Drill',
  steps: [
    { type: 'draw', par: 1.5 },
    { type: 'shot', par: 0.25 },
    { type: 'shot', par: 0.2 },
  ],
};

/** Has an untimed step, so the drill has no total par. */
const MOZAMBIQUE: DrillInput = {
  name: 'Mozambique',
  steps: [{ type: 'draw', par: 1.5 }, { type: 'shot' }, { type: 'holster' }],
};

/** Holds a step type the editor no longer offers for new steps. */
const EL_PRESIDENTE: DrillInput = {
  name: 'El Presidente',
  steps: [
    { type: 'shot', par: 0.3 },
    { type: 'transition', par: 0.4 },
    { type: 'shot', par: 0.3 },
  ],
};

/** Let pending storage reads and the state updates they cause land. */
const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>(resolve => {
      setImmediate(resolve);
    });
  });
};

type Harness = {
  tree: ReactTestRenderer;
  /** Point the editor at another drill, as a second navigation would. */
  openDrill: (id: string) => Promise<void>;
  /** The route on screen, e.g. the Drills list after going back. */
  currentRoute: () => { name: string; params?: object } | undefined;
};

const mounted: ReactTestRenderer[] = [];

/** Mount the editor on `id`, or on a new drill, without waiting for it. */
const mountEditor = (id?: string): Harness => {
  const navigationRef = createNavigationContainerRef<TestTabParamList>();
  let tree: ReactTestRenderer | undefined;
  act(() => {
    tree = create(
      <GestureHandlerRootView>
        <SafeAreaProvider initialMetrics={metrics}>
          <NavigationContainer ref={navigationRef}>
            <Tab.Navigator
              initialRouteName="SequenceEditor"
              screenOptions={{ headerShown: false }}
            >
              <Tab.Screen name="Drills" component={Blank} />
              <Tab.Screen
                name="SequenceEditor"
                component={SequenceEditorScreen}
                initialParams={id === undefined ? {} : { id }}
              />
            </Tab.Navigator>
          </NavigationContainer>
        </SafeAreaProvider>
      </GestureHandlerRootView>,
    );
  });
  if (tree === undefined) {
    throw new Error('render failed');
  }
  mounted.push(tree);

  return {
    tree,
    openDrill: async nextId => {
      act(() => {
        navigationRef.navigate('SequenceEditor', { id: nextId });
      });
      await settle();
    },
    currentRoute: () => navigationRef.getCurrentRoute(),
  };
};

/** Mount the editor and wait until it shows what is in storage. */
const renderEditor = async (id?: string): Promise<Harness> => {
  const harness = mountEditor(id);
  await settle();
  return harness;
};

const byTestId = (tree: ReactTestRenderer, testID: string) =>
  tree.root.findAllByProps({ testID });

const has = (tree: ReactTestRenderer, testID: string): boolean =>
  byTestId(tree, testID).length > 0;

const first = (tree: ReactTestRenderer, testID: string): ReactTestInstance => {
  const [node] = byTestId(tree, testID);
  if (node === undefined) {
    throw new Error(`nothing is rendered for "${testID}"`);
  }
  return node;
};

/**
 * The first element with this `testID` that was given `prop`. A `testID`
 * is forwarded through several nested elements, and a wrapper such as
 * `Select` carries it without the handler or state of the control inside.
 */
const withProp = (
  tree: ReactTestRenderer,
  testID: string,
  prop: string,
): ReactTestInstance => {
  const node = byTestId(tree, testID).find(
    candidate => candidate.props[prop] !== undefined,
  );
  if (node === undefined) {
    throw new Error(`nothing with "${prop}" is rendered for "${testID}"`);
  }
  return node;
};

/** Every string rendered under `node`, in the order it is shown. */
const textsUnder = (node: ReactTestInstance): string[] =>
  node.children.flatMap(child =>
    typeof child === 'string' ? [child] : textsUnder(child),
  );

/** What the element with this `testID` shows, as one string. */
const textOf = (tree: ReactTestRenderer, testID: string): string =>
  textsUnder(first(tree, testID)).join('');

/** Every string on the screen, to look for a line that has no `testID`. */
const allText = (tree: ReactTestRenderer): string[] => textsUnder(tree.root);

const press = async (tree: ReactTestRenderer, testID: string) => {
  await act(async () => {
    withProp(tree, testID, 'onPress').props.onPress();
  });
};

const pressLabelled = async (tree: ReactTestRenderer, label: string) => {
  await act(async () => {
    tree.root.findAllByProps({ label })[0].props.onPress();
  });
  await settle();
};

const type = async (tree: ReactTestRenderer, testID: string, text: string) => {
  await act(async () => {
    first(tree, testID).props.onChangeText(text);
  });
};

const isDisabled = (tree: ReactTestRenderer, testID: string): boolean =>
  withProp(tree, testID, 'accessibilityState').props.accessibilityState
    .disabled === true;

const spokenLabel = (tree: ReactTestRenderer, testID: string): string =>
  withProp(tree, testID, 'accessibilityLabel').props.accessibilityLabel;

/** The scroll view holding the editor's form, as the screen's ref sees it. */
const editorScroll = (tree: ReactTestRenderer): ScrollView => {
  const field = first(tree, 'input-drill-name');
  const scroll = tree.root
    .findAllByType(ScrollView)
    .find(candidate => isUnder(candidate)(field));
  if (scroll === undefined || scroll.instance === null) {
    throw new Error('the editor has no scroll view');
  }
  return scroll.instance as ScrollView;
};

/**
 * Watch the editor's `scrollTo` from now on. The ScrollView mock shares one
 * `jest.fn` across instances and tests, so earlier calls are cleared.
 */
const watchScroll = (tree: ReactTestRenderer) => {
  const scrollTo = jest.spyOn(editorScroll(tree), 'scrollTo');
  scrollTo.mockClear();
  return scrollTo;
};

/** Whether `node` sits somewhere inside `ancestor`. */
const isUnder =
  (ancestor: ReactTestInstance) =>
  (node: ReactTestInstance): boolean => {
    for (let at: ReactTestInstance | null = node; at; at = at.parent) {
      if (at === ancestor) {
        return true;
      }
    }
    return false;
  };

/** How many step rows are on screen. */
const stepCount = (tree: ReactTestRenderer): number => {
  let count = 0;
  while (has(tree, `row-step-${count}`)) {
    count += 1;
  }
  return count;
};

/**
 * The type of each step, top to bottom, read from the name its row shows
 * without the number a repeated type is given ("Shot 2" is a Shot).
 */
const stepTypes = (tree: ReactTestRenderer): string[] =>
  Array.from({ length: stepCount(tree) }, (_, i) =>
    textOf(tree, `text-step-label-${i}`).replace(/ \d+$/, ''),
  );

/** Rendering a full drill takes ~2s alone, more with every worker busy. */
const FULL_DRILL_TIMEOUT_MS = 15_000;

/** What each step's par control shows, top to bottom. */
const stepPars = (tree: ReactTestRenderer): string[] =>
  Array.from({ length: stepCount(tree) }, (_, i) =>
    textOf(tree, `btn-par-step-${i}`),
  );

/** The types on offer in the open step type sheet. */
const offeredTypes = (tree: ReactTestRenderer): string[] => {
  const prefix = 'select-step-type-option-';
  const values = tree.root
    .findAll(
      node =>
        typeof node.props.testID === 'string' &&
        node.props.testID.startsWith(prefix),
    )
    .map(node => (node.props.testID as string).slice(prefix.length));
  // A `testID` is forwarded through several nested elements.
  return [...new Set(values)];
};

const addSteps = async (tree: ReactTestRenderer, count: number) => {
  for (let i = 0; i < count; i += 1) {
    await press(tree, 'btn-add-step');
  }
};

const chooseType = async (
  tree: ReactTestRenderer,
  position: number,
  stepType: string,
) => {
  await press(tree, `select-step-${position}`);
  await press(tree, `select-step-type-option-${stepType}`);
};

const choosePreset = async (
  tree: ReactTestRenderer,
  position: number,
  preset: string,
) => {
  await press(tree, `btn-par-step-${position}`);
  await press(tree, `opt-par-${preset}`);
};

const typeCustomPar = async (
  tree: ReactTestRenderer,
  position: number,
  text: string,
) => {
  await press(tree, `btn-par-step-${position}`);
  await type(tree, 'input-par-custom', text);
};

const parPickerIsOpen = (tree: ReactTestRenderer): boolean =>
  has(tree, 'text-par-heading');

const typeSheetIsOpen = (tree: ReactTestRenderer): boolean =>
  has(tree, 'select-step-type-options');

/** The title row of the open sheet, as a screen reader hears it. */
const sheetTitle = (tree: ReactTestRenderer): string | undefined =>
  tree.root.findAll(
    node =>
      typeof node.type === 'string' &&
      node.props.accessibilityRole === 'header' &&
      typeof node.props.accessibilityLabel === 'string' &&
      / (par|type)$/.test(node.props.accessibilityLabel),
  )[0]?.props.accessibilityLabel;

/** The subtitle under the screen title: the line after it. */
const subtitle = (tree: ReactTestRenderer): string => {
  const texts = allText(tree);
  const title = texts.findIndex(
    text => text === 'New drill' || text === 'Edit drill',
  );
  return texts[title + 1];
};

describe('SequenceEditorScreen', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  afterEach(() => {
    // Unmount, or the navigator's pending work outlives the test.
    act(() => {
      mounted.splice(0).forEach(tree => tree.unmount());
    });
    jest.restoreAllMocks();
  });

  describe('a new drill', () => {
    it('opens empty, ready to be named', async () => {
      const { tree } = await renderEditor();

      expect(allText(tree)).toContain('New drill');
      expect(subtitle(tree)).toBe('Name it, then add the actions in order');
      expect(first(tree, 'input-drill-name').props.value).toBe('');
      expect(has(tree, 'text-editor-loading')).toBe(false);
    });

    it('says only that there are no steps yet', async () => {
      const { tree } = await renderEditor();

      expect(textsUnder(first(tree, 'state-steps-empty'))).toEqual([
        'No steps yet',
      ]);
      expect(stepCount(tree)).toBe(0);
      expect(has(tree, 'text-preview')).toBe(false);
    });

    it('does not read storage', async () => {
      const loadById = jest.spyOn(DrillStorageService, 'loadById');

      await renderEditor();

      expect(loadById).not.toHaveBeenCalled();
    });

    it('takes a name no longer than a drill may have', async () => {
      const { tree } = await renderEditor();

      await type(tree, 'input-drill-name', 'Bill Drill');

      expect(first(tree, 'input-drill-name').props.value).toBe('Bill Drill');
      expect(first(tree, 'input-drill-name').props.maxLength).toBe(
        MAX_DRILL_NAME_LENGTH,
      );
    });
  });

  describe('adding steps', () => {
    it('opens the drill with a draw, then adds shots', async () => {
      const { tree } = await renderEditor();

      await addSteps(tree, 3);

      expect(stepTypes(tree)).toEqual(['Draw', 'Shot', 'Shot']);
      expect(has(tree, 'state-steps-empty')).toBe(false);
    });

    it('adds each step untimed', async () => {
      const { tree } = await renderEditor();

      await addSteps(tree, 3);

      // The first shot ends the draw, and has a par of its own all the same.
      expect(stepPars(tree)).toEqual(['+ par', '+ par', '+ par']);
      expect(spokenLabel(tree, 'btn-par-step-2')).toBe('Set par for step 3');
    });

    it('numbers the steps in order for a screen reader', async () => {
      const { tree } = await renderEditor();

      await addSteps(tree, 3);

      expect(spokenLabel(tree, 'select-step-0')).toMatch(/^Step 1, /);
      expect(spokenLabel(tree, 'select-step-2')).toMatch(/^Step 3, /);
    });

    it('heads the steps with how many there are', async () => {
      const { tree } = await renderEditor();
      expect(allText(tree)).toContain('Steps');

      await addSteps(tree, 3);

      expect(allText(tree)).toContain('Steps · 3');
      expect(allText(tree)).not.toContain('Steps');
    });

    it('does not explain pars under the Steps heading', async () => {
      const { tree } = await renderEditor();
      const explainsPars = () =>
        allText(tree).some(text => text.startsWith('Tap a par'));
      expect(explainsPars()).toBe(false);

      // A draw alone, then a draw ended by a shot: once each wording.
      await addSteps(tree, 1);
      expect(explainsPars()).toBe(false);

      await addSteps(tree, 1);
      expect(explainsPars()).toBe(false);
    });

    it('takes a par for the shot that ends the draw', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 2);

      await choosePreset(tree, 1, '1.5');

      expect(stepPars(tree)).toEqual(['+ par', '1.50s']);
    });

    it('counts the steps and shots under the title', async () => {
      const { tree } = await renderEditor();

      await addSteps(tree, 1);
      expect(subtitle(tree)).toBe('1 step · 0 shots');

      await addSteps(tree, 1);
      expect(subtitle(tree)).toBe('2 steps · 1 shot');

      await addSteps(tree, 1);
      expect(subtitle(tree)).toBe('3 steps · 2 shots');
    });

    it('follows a drill whose draw was removed with a draw again', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);
      await press(tree, 'btn-remove-step-0');

      await addSteps(tree, 1);

      expect(stepTypes(tree)).toEqual(['Draw']);
    });

    it('tells a screen reader which step was added', async () => {
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockClear();
      const { tree } = await renderEditor();

      await addSteps(tree, 2);

      expect(announce.mock.calls).toEqual([
        ['Added step 1, Draw'],
        ['Added step 2, Shot'],
      ]);
    });

    it(
      'stops at the most steps a drill may have',
      async () => {
        const full = await saveDrill({
          name: 'Endurance',
          steps: Array.from({ length: MAX_DRILL_STEPS }, () => ({
            type: 'shot' as const,
          })),
        });
        const { tree } = await renderEditor(full.id);
        expect(stepCount(tree)).toBe(MAX_DRILL_STEPS);

        expect(isDisabled(tree, 'btn-add-step')).toBe(true);
        expect(first(tree, 'btn-add-step').props.disabled).toBe(true);
        expect(textOf(tree, 'text-step-limit')).toBe(
          `A drill can have at most ${MAX_DRILL_STEPS} steps.`,
        );

        await press(tree, 'btn-remove-step-0');

        expect(isDisabled(tree, 'btn-add-step')).toBe(false);
        expect(has(tree, 'text-step-limit')).toBe(false);
      },
      FULL_DRILL_TIMEOUT_MS,
    );
  });

  describe('changing a step type', () => {
    it('offers draw, shot, reload, rack and holster', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'select-step-0');

      expect(offeredTypes(tree)).toEqual([
        'draw',
        'shot',
        'reload',
        'rack',
        'holster',
      ]);
    });

    it('opens one sheet titled for the step pressed, its type ticked', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      expect(typeSheetIsOpen(tree)).toBe(false);

      await press(tree, 'select-step-1');

      expect(sheetTitle(tree)).toBe('Step 2 type');
      expect(byTestId(tree, 'select-step-type-options').length).toBeGreaterThan(
        0,
      );
      expect(
        withProp(tree, 'select-step-type-option-shot', 'accessibilityState')
          .props.accessibilityState,
      ).toEqual({ selected: true });
      // A draw can only be the first step.
      expect(offeredTypes(tree)).not.toContain('draw');
    });

    it('offers a draw only for the first step', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);

      await press(tree, 'select-step-0');
      expect(offeredTypes(tree)).toContain('draw');
      await chooseType(tree, 0, 'shot');

      await press(tree, 'select-step-2');
      expect(offeredTypes(tree)).toEqual(['shot', 'reload', 'rack', 'holster']);
    });

    it('explains each type in the sheet', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'select-step-0');

      expect(allText(tree)).toEqual(
        expect.arrayContaining([
          'From the holster',
          'One round downrange',
          'Magazine change',
          'Cycle the slide',
          'Make safe',
        ]),
      );
    });

    it('closes the sheet once a type is chosen', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 2);

      await chooseType(tree, 1, 'reload');

      expect(typeSheetIsOpen(tree)).toBe(false);
    });

    it('closes the sheet without a change from its close button', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 2);

      await press(tree, 'select-step-1');
      await press(tree, 'select-step-type-close');

      expect(typeSheetIsOpen(tree)).toBe(false);
      expect(stepTypes(tree)).toEqual(['Draw', 'Shot']);
    });

    it('changes only the step that was picked', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);

      await chooseType(tree, 1, 'reload');

      expect(stepTypes(tree)).toEqual(['Draw', 'Reload', 'Shot']);
      expect(subtitle(tree)).toBe('3 steps · 1 shot');
    });

    it('keeps the par the step already had', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      await choosePreset(tree, 2, '0.25');

      await chooseType(tree, 2, 'rack');

      expect(stepTypes(tree)).toEqual(['Draw', 'Shot', 'Rack']);
      expect(stepPars(tree)).toEqual(['+ par', '+ par', '0.25s']);
    });
  });

  describe('setting a step par', () => {
    it('opens a picker headed by the step it is for', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      expect(parPickerIsOpen(tree)).toBe(false);

      await press(tree, 'btn-par-step-2');

      expect(sheetTitle(tree)).toBe('Step 3 par');
      expect(textOf(tree, 'text-par-heading')).toBe(
        'Max time from the previous step to this one.',
      );
    });

    it('shows the presets before the custom field', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'btn-par-step-0');

      const texts = allText(tree);
      expect(texts.indexOf('No par')).toBeGreaterThanOrEqual(0);
      expect(texts.indexOf('No par')).toBeLessThan(
        texts.indexOf('Custom par · seconds'),
      );
    });

    it('keeps a scrollbar on the preset list so its length shows', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'btn-par-step-0');

      const list = first(tree, 'list-par-presets');
      expect(list.props.showsVerticalScrollIndicator).toBe(true);
      expect(list.props.persistentScrollbar).toBe(true);
    });

    it('says the first step is timed from the timer start', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 2);

      await press(tree, 'btn-par-step-0');

      expect(allText(tree)).toContain(
        'Max time from the timer start to this step.',
      );
    });

    it('sets a preset par and closes the picker', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);

      await choosePreset(tree, 2, '0.25');

      expect(stepPars(tree)).toEqual(['+ par', '+ par', '0.25s']);
      expect(spokenLabel(tree, 'btn-par-step-2')).toBe(
        'Change par for step 3, currently 0.25 seconds',
      );
      expect(parPickerIsOpen(tree)).toBe(false);
    });

    it('says a one-second par in the singular', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await choosePreset(tree, 0, '1');

      expect(spokenLabel(tree, 'btn-par-step-0')).toBe(
        'Change par for step 1, currently 1 second',
      );
    });

    it('sets a typed par to the hundredth of a second', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await typeCustomPar(tree, 0, '1.756');
      await press(tree, 'btn-par-custom-set');

      expect(stepPars(tree)).toEqual(['1.76s']);
      expect(parPickerIsOpen(tree)).toBe(false);
    });

    it('reads a comma as the decimal separator', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await typeCustomPar(tree, 0, '0,35');
      await press(tree, 'btn-par-custom-set');

      expect(stepPars(tree)).toEqual(['0.35s']);
    });

    it.each<[string, string]>([
      ['nothing', ''],
      ['zero', '0'],
      ['a time over the limit', '60.01'],
      ['text that is not a time', '1.2.3'],
    ])('will not set %s as a par', async (_case, text) => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await typeCustomPar(tree, 0, text);

      expect(isDisabled(tree, 'btn-par-custom-set')).toBe(true);
      await press(tree, 'btn-par-custom-set');
      expect(parPickerIsOpen(tree)).toBe(true);
      expect(textOf(tree, 'text-par-custom-hint')).toBe(
        'From 0.01 to 60 seconds.',
      );
    });

    it('accepts the longest par a step may have', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await typeCustomPar(tree, 0, '60');
      expect(isDisabled(tree, 'btn-par-custom-set')).toBe(false);
      await press(tree, 'btn-par-custom-set');

      expect(stepPars(tree)).toEqual(['60.00s']);
    });

    it('starts the custom field from the par the step has', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      await choosePreset(tree, 0, '1.5');

      await press(tree, 'btn-par-step-0');
      expect(first(tree, 'input-par-custom').props.value).toBe('1.50');
      await press(tree, 'btn-par-close');

      await press(tree, 'btn-par-step-2');
      expect(first(tree, 'input-par-custom').props.value).toBe('');
    });

    it('forgets what was typed when the picker is closed', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);
      await typeCustomPar(tree, 0, '9.99');
      await press(tree, 'btn-par-close');

      await press(tree, 'btn-par-step-0');

      expect(first(tree, 'input-par-custom').props.value).toBe('');
    });

    it('marks the preset the step is set to', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'btn-par-step-0');
      expect(first(tree, 'opt-par-none').props.accessibilityState).toEqual({
        selected: true,
      });
      await press(tree, 'opt-par-0.5');

      await press(tree, 'btn-par-step-0');
      expect(first(tree, 'opt-par-0.5').props.accessibilityState).toEqual({
        selected: true,
      });
      expect(first(tree, 'opt-par-none').props.accessibilityState).toEqual({
        selected: false,
      });
    });

    it('says each preset in words', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'btn-par-step-0');

      expect(spokenLabel(tree, 'opt-par-none')).toBe('No par, Untimed step');
      expect(spokenLabel(tree, 'opt-par-0.25')).toBe(
        '0.25 seconds, Comfortable split',
      );
      expect(spokenLabel(tree, 'opt-par-1')).toBe('1 second');
    });

    it('offers only presets a drill can be saved with', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);
      await press(tree, 'btn-par-step-0');
      const prefix = 'opt-par-';
      const presets = [
        ...new Set(
          tree.root
            .findAll(
              node =>
                typeof node.props.testID === 'string' &&
                node.props.testID.startsWith(prefix),
            )
            .map(node => (node.props.testID as string).slice(prefix.length)),
        ),
      ].filter(preset => preset !== 'none');
      await press(tree, 'btn-par-close');
      expect(presets.length).toBeGreaterThan(0);

      for (const preset of presets) {
        expect(isStepPar(Number(preset))).toBe(true);
        await choosePreset(tree, 0, preset);
        expect(stepPars(tree)).toEqual([`${Number(preset).toFixed(2)}s`]);
      }
    });

    it('closes from a close button that is announced as one', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'btn-par-step-0');

      const close = withProp(tree, 'btn-par-close', 'onPress');
      expect(close.props.accessibilityRole).toBe('button');
      expect(close.props.accessibilityLabel).toBe('Close par picker');
      await press(tree, 'btn-par-close');
      expect(parPickerIsOpen(tree)).toBe(false);
    });

    it('closes from the backdrop too', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'btn-par-step-0');
      await press(tree, 'btn-par-backdrop');

      expect(parPickerIsOpen(tree)).toBe(false);
    });

    it('clears the par with "No par"', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);
      await choosePreset(tree, 0, '0.25');

      await choosePreset(tree, 0, 'none');

      expect(stepPars(tree)).toEqual(['+ par']);
      expect(spokenLabel(tree, 'btn-par-step-0')).toBe('Set par for step 1');
    });

    it('leaves the par alone when the picker is dismissed', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);
      await choosePreset(tree, 0, '0.25');

      await press(tree, 'btn-par-step-0');
      await press(tree, 'btn-par-close');

      expect(parPickerIsOpen(tree)).toBe(false);
      expect(stepPars(tree)).toEqual(['0.25s']);
    });

    it('adds up the pars under the title once every step has one', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);

      await choosePreset(tree, 0, '1.5');
      await choosePreset(tree, 2, '0.25');
      expect(subtitle(tree)).toBe('3 steps · 2 shots');

      // The draw and the shot that ends it are both counted.
      await choosePreset(tree, 1, '1');
      expect(subtitle(tree)).toBe('3 steps · 2 shots · Par 2.75s');
    });
  });

  describe('removing a step', () => {
    it('removes that step and closes the gap in the numbering', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      await chooseType(tree, 1, 'reload');

      await press(tree, 'btn-remove-step-0');

      expect(stepTypes(tree)).toEqual(['Reload', 'Shot']);
      expect(spokenLabel(tree, 'select-step-0')).toMatch(/^Step 1, /);
    });

    it('leaves the type and par of the steps around it', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      await choosePreset(tree, 0, '1.5');
      await choosePreset(tree, 2, '0.25');

      await press(tree, 'btn-remove-step-1');

      expect(stepTypes(tree)).toEqual(['Draw', 'Shot']);
      expect(stepPars(tree)).toEqual(['1.50s', '0.25s']);
    });

    it('names the step it removes for a screen reader', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);

      expect(spokenLabel(tree, 'btn-remove-step-0')).toBe(
        'Remove step 1, Draw',
      );
      expect(spokenLabel(tree, 'btn-remove-step-2')).toBe(
        'Remove step 3, Shot 2',
      );
    });

    it('tells a screen reader which step was removed', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockClear();

      await press(tree, 'btn-remove-step-2');

      expect(announce.mock.calls).toEqual([['Removed step 3, Shot 2']]);
    });

    describe('where screen reader focus goes', () => {
      // The control a ref points at, told apart by its `testID`.
      const nodeWith = (testID: string) =>
        expect.objectContaining({ props: expect.objectContaining({ testID }) });
      let setFocus: jest.SpyInstance;
      let handleOf: jest.Mock;
      let handleSpy: jest.SpyInstance;

      beforeEach(() => {
        setFocus = jest
          .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
          .mockImplementation(() => {});
        // The test renderer has no native tags: hand out one per node.
        const tags = new Map<unknown, number>();
        handleOf = jest.fn((node: unknown) => {
          if (node === null || node === undefined) {
            return null;
          }
          if (!tags.has(node)) {
            tags.set(node, tags.size + 1);
          }
          return tags.get(node) ?? null;
        });
        // `findNodeHandle` is an accessor on the package, so spy on the
        // getter; the cast is only to let TypeScript see it as one.
        const reactNative = jest.requireActual('react-native') as {
          readonly findNodeHandle: number;
        };
        handleSpy = jest
          .spyOn(reactNative, 'findNodeHandle', 'get')
          .mockReturnValue(handleOf as never);
      });

      afterEach(() => {
        setFocus.mockRestore();
        handleSpy.mockRestore();
      });

      it('moves to the step that took the place of the removed one', async () => {
        const { tree } = await renderEditor();
        await addSteps(tree, 3);

        await press(tree, 'btn-remove-step-1');

        expect(setFocus).toHaveBeenCalledTimes(1);
        const tag = setFocus.mock.calls[0][0];
        expect(handleOf).toHaveBeenLastCalledWith(
          nodeWith('btn-remove-step-1'),
        );
        expect(tag).toEqual(expect.any(Number));
      });

      it('moves to the step before it when the last one was removed', async () => {
        const { tree } = await renderEditor();
        await addSteps(tree, 3);

        await press(tree, 'btn-remove-step-2');

        expect(setFocus).toHaveBeenCalledTimes(1);
        expect(handleOf).toHaveBeenLastCalledWith(
          nodeWith('btn-remove-step-1'),
        );
      });

      it('moves to Add step when no step is left', async () => {
        const { tree } = await renderEditor();
        await addSteps(tree, 1);

        await press(tree, 'btn-remove-step-0');

        expect(setFocus).toHaveBeenCalledTimes(1);
        expect(handleOf).toHaveBeenLastCalledWith(nodeWith('btn-add-step'));
      });

      it('stays put when adding a step', async () => {
        const { tree } = await renderEditor();

        await addSteps(tree, 2);

        expect(setFocus).not.toHaveBeenCalled();
      });
    });

    it('shows the empty state again once the last step is gone', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await press(tree, 'btn-remove-step-0');

      expect(has(tree, 'state-steps-empty')).toBe(true);
      expect(has(tree, 'text-preview')).toBe(false);
      expect(subtitle(tree)).toBe('Name it, then add the actions in order');
    });
  });

  describe('reordering steps', () => {
    const ROW_HEIGHT = 60;

    /** Build a reload, a shot and a shot, with a par on the first two. */
    const buildThreeSteps = async (tree: ReactTestRenderer) => {
      // No draw: a draw holds first place, so these steps move freely.
      await addSteps(tree, 3);
      await chooseType(tree, 0, 'reload');
      await choosePreset(tree, 0, '1.5');
      await choosePreset(tree, 1, '0.25');
    };

    /** Report each row's height, as the layout pass does on a device. */
    const measureRows = (tree: ReactTestRenderer) => {
      act(() => {
        for (let i = 0; i < stepCount(tree); i += 1) {
          first(tree, `draggable-step-${i}`).props.onLayout({
            nativeEvent: { layout: { height: ROW_HEIGHT } },
          });
        }
      });
    };

    /** What the row at `position` hands its gesture. */
    const rowHandlers = (tree: ReactTestRenderer, position: number) =>
      tree.root.findAll(
        node =>
          node.props.position === position && node.props.onBegin !== undefined,
      )[0].props;

    const land = async () => {
      await act(async () => {
        await new Promise<void>(resolve => {
          setTimeout(resolve, STEP_DRAG_SETTLE_MS * 2);
        });
      });
    };

    /**
     * Hold the row at `position` and drag it by `translationY`, still held.
     * Through the row's own handlers: the gesture test helper always ends a
     * gesture it fires, so it cannot stop part way.
     */
    const holdAndDrag = async (
      tree: ReactTestRenderer,
      position: number,
      translationY: number,
    ) => {
      const { id, onBegin, onUpdate } = rowHandlers(tree, position);
      await act(async () => {
        onBegin(id);
        onUpdate(id, translationY, 400 + translationY);
      });
    };

    /** Let go of the row at `position`, and let it land. */
    const letGo = async (tree: ReactTestRenderer, position: number) => {
      const { id, onEnd } = rowHandlers(tree, position);
      await act(async () => {
        onEnd(id, false);
      });
      await land();
    };

    const drag = async (position: number, translationY: number) => {
      await act(async () => {
        fireGestureHandler(getByGestureTestId(`drag-step-${position}`), [
          { state: State.BEGAN },
          { state: State.ACTIVE },
          { translationY, absoluteY: 400 + translationY },
          { state: State.END, translationY, absoluteY: 400 + translationY },
        ]);
      });
      await land();
    };

    const action = async (
      tree: ReactTestRenderer,
      position: number,
      actionName: 'moveUp' | 'moveDown',
    ) => {
      await act(async () => {
        first(tree, `select-step-${position}`).props.onAccessibilityAction({
          nativeEvent: { actionName },
        });
      });
      await settle();
    };

    const offeredMoves = (tree: ReactTestRenderer, position: number) =>
      first(tree, `select-step-${position}`).props.accessibilityActions.map(
        (offered: { label: string }) => offered.label,
      );

    it('offers no reorder mode or move buttons', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);

      expect(has(tree, 'btn-reorder-steps')).toBe(false);
      expect(has(tree, 'btn-move-up-step-1')).toBe(false);
      expect(has(tree, 'btn-move-down-step-1')).toBe(false);
    });

    it('drags a step down, keeping its type and par', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);
      measureRows(tree);

      await drag(0, ROW_HEIGHT);

      expect(stepTypes(tree)).toEqual(['Shot', 'Reload', 'Shot']);
      expect(stepPars(tree)).toEqual(['0.25s', '1.50s', '+ par']);
    });

    it('drags a step up past two others', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);
      measureRows(tree);

      await drag(2, -ROW_HEIGHT * 2);

      expect(stepTypes(tree)).toEqual(['Shot', 'Reload', 'Shot']);
      expect(stepPars(tree)).toEqual(['+ par', '1.50s', '0.25s']);
    });

    it('says what is moving and where it would land while held', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);
      measureRows(tree);

      await holdAndDrag(tree, 2, -ROW_HEIGHT);

      expect(textOf(tree, 'header-steps-status')).toBe(
        'Moving Shot 2 · Let go to drop',
      );
      expect(textOf(tree, 'slot-step-drop')).toBe('Drops in as step 2');
      expect(textOf(tree, 'text-preview')).toBe(
        'Reload (1.50s)  →  Shot 1  →  Shot 2 (0.25s)',
      );

      await letGo(tree, 2);

      expect(has(tree, 'header-steps-status')).toBe(false);
      expect(has(tree, 'slot-step-drop')).toBe(false);
    });

    it('changes nothing until it is let go', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);
      measureRows(tree);

      await holdAndDrag(tree, 0, ROW_HEIGHT);

      expect(stepTypes(tree)).toEqual(['Reload', 'Shot', 'Shot']);

      await letGo(tree, 0);

      expect(stepTypes(tree)).toEqual(['Shot', 'Reload', 'Shot']);
    });

    it('puts the row back when the system takes the drag away', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);
      measureRows(tree);
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockClear();

      await act(async () => {
        fireGestureHandler(getByGestureTestId('drag-step-0'), [
          { state: State.BEGAN },
          { state: State.ACTIVE },
          { translationY: ROW_HEIGHT * 2, absoluteY: 520 },
          {
            state: State.CANCELLED,
            translationY: ROW_HEIGHT * 2,
            absoluteY: 520,
          },
        ]);
      });
      await land();

      expect(stepTypes(tree)).toEqual(['Reload', 'Shot', 'Shot']);
      expect(stepPars(tree)).toEqual(['1.50s', '0.25s', '+ par']);
      expect(has(tree, 'slot-step-drop')).toBe(false);
      expect(announce).not.toHaveBeenCalled();
    });

    it('changes nothing when let go where it began', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);
      measureRows(tree);

      await drag(1, 5);

      expect(stepPars(tree)).toEqual(['1.50s', '0.25s', '+ par']);
    });

    it('stops a dragged step below an opening draw', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      await choosePreset(tree, 2, '0.25');
      measureRows(tree);

      await drag(2, -ROW_HEIGHT * 5);

      expect(stepTypes(tree)).toEqual(['Draw', 'Shot', 'Shot']);
      expect(stepPars(tree)).toEqual(['+ par', '0.25s', '+ par']);
    });

    it('does not lift an opening draw, or show it a grip', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      measureRows(tree);

      await drag(0, ROW_HEIGHT * 2);

      expect(stepTypes(tree)).toEqual(['Draw', 'Shot', 'Shot']);
      expect(offeredMoves(tree, 0)).toEqual([]);
      expect(has(tree, 'slot-step-drop')).toBe(false);
    });

    it('saves the order a drag left', async () => {
      const { tree } = await renderEditor();
      await type(tree, 'input-drill-name', 'Order');
      await buildThreeSteps(tree);
      measureRows(tree);

      await drag(0, ROW_HEIGHT * 2);
      await press(tree, 'btn-save-drill');
      await settle();

      const [saved] = await loadDrills();
      expect(saved.steps.map(step => step.type)).toEqual([
        'shot',
        'shot',
        'reload',
      ]);
    });

    it('tells a screen reader where a dragged step went', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);
      measureRows(tree);
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockClear();

      await drag(2, -ROW_HEIGHT);

      expect(announce).toHaveBeenCalledWith('Moved step 3, Shot 2, to step 2');
    });

    it('moves a step by action, keeping its type and par', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);

      await action(tree, 0, 'moveDown');

      expect(stepTypes(tree)).toEqual(['Shot', 'Reload', 'Shot']);
      expect(stepPars(tree)).toEqual(['0.25s', '1.50s', '+ par']);
    });

    it('renumbers the steps, the preview and the line under the title', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);

      await action(tree, 0, 'moveDown');
      await action(tree, 1, 'moveDown');

      expect(spokenLabel(tree, 'select-step-2')).toMatch(/^Step 3, /);
      expect(textOf(tree, 'text-step-label-2')).toBe('Reload');
      expect(textOf(tree, 'text-preview')).toBe(
        'Shot 1 (0.25s)  →  Shot 2  →  Reload (1.50s)',
      );
      expect(subtitle(tree)).toBe('3 steps · 2 shots');
    });

    it('offers no move up on the first step or move down on the last', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);

      expect(offeredMoves(tree, 0)).toEqual(['Move down']);
      expect(offeredMoves(tree, 1)).toEqual(['Move up', 'Move down']);
      expect(offeredMoves(tree, 2)).toEqual(['Move up']);
    });

    it('keeps a draw in first place when moving by action', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);

      expect(offeredMoves(tree, 0)).toEqual([]);
      expect(offeredMoves(tree, 1)).toEqual(['Move down']);
    });

    it('tells a screen reader where a step moved by action went', async () => {
      const { tree } = await renderEditor();
      await buildThreeSteps(tree);
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockClear();

      await action(tree, 2, 'moveUp');

      expect(announce).toHaveBeenCalledWith(
        'Moved step 3, Shot 2, up to step 2',
      );
    });
  });

  describe('the preview', () => {
    it('shows the sequence in order with each par', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      await choosePreset(tree, 0, '1.5');
      await choosePreset(tree, 2, '0.25');

      expect(textOf(tree, 'text-preview')).toBe(
        'Draw (1.50s)  →  Shot 1  →  Shot 2 (0.25s)',
      );
    });

    it('follows every change to the steps', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 2);
      expect(textOf(tree, 'text-preview')).toBe('Draw  →  Shot');

      await chooseType(tree, 0, 'shot');
      expect(textOf(tree, 'text-preview')).toBe('Shot 1  →  Shot 2');

      await press(tree, 'btn-remove-step-1');
      expect(textOf(tree, 'text-preview')).toBe('Shot');
    });

    it('reads as one sentence to a screen reader', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 3);
      await choosePreset(tree, 0, '1.5');
      await choosePreset(tree, 2, '1');

      expect(first(tree, 'text-preview').props.accessible).toBe(true);
      expect(spokenLabel(tree, 'text-preview')).toBe(
        'Draw, 1.5 seconds; then Shot 1; then Shot 2, 1 second',
      );
    });
  });

  describe('the save button', () => {
    it('stays disabled until the drill has a name and a step', async () => {
      const { tree } = await renderEditor();
      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);

      await type(tree, 'input-drill-name', 'Bill Drill');
      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);

      await addSteps(tree, 1);
      expect(isDisabled(tree, 'btn-save-drill')).toBe(false);
    });

    it('does not count a name made of spaces', async () => {
      const { tree } = await renderEditor();
      await addSteps(tree, 1);

      await type(tree, 'input-drill-name', '   ');

      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
    });

    it('sits under the preview, not in the header', async () => {
      const { tree } = await renderEditor();
      await type(tree, 'input-drill-name', 'Bill Drill');
      await addSteps(tree, 1);

      const header = first(tree, 'screen-header');
      expect(has(tree, 'btn-save-drill')).toBe(true);
      expect(byTestId(tree, 'btn-save-drill').some(isUnder(header))).toBe(
        false,
      );
      expect(first(tree, 'screen-drill-editor').props.action).toBeUndefined();

      const texts = allText(tree);
      expect(texts.indexOf(textOf(tree, 'btn-save-drill'))).toBeGreaterThan(
        texts.indexOf('Preview'),
      );
    });

    it('is offered, greyed, before the drill has any step', async () => {
      const { tree } = await renderEditor();

      expect(has(tree, 'text-preview')).toBe(false);
      expect(has(tree, 'btn-save-drill')).toBe(true);
      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
    });

    it('gives a screen reader no hint while the drill lacks a name or a step', async () => {
      const { tree } = await renderEditor();
      const hint = () =>
        byTestId(tree, 'btn-save-drill').find(
          node => node.props.accessibilityRole === 'button',
        )?.props.accessibilityHint;
      expect(hint()).toBeUndefined();

      await addSteps(tree, 1);
      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
      expect(hint()).toBeUndefined();

      await type(tree, 'input-drill-name', 'Bill Drill');
      await press(tree, 'btn-remove-step-0');
      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
      expect(hint()).toBeUndefined();
    });

    it('reads Save drill for a new drill', async () => {
      const { tree } = await renderEditor();

      expect(textOf(tree, 'btn-save-drill')).toBe('Save drill');
      expect(spokenLabel(tree, 'btn-save-drill')).toBe('Save drill');
    });

    it('puts nothing between the steps and the save button for a new drill', async () => {
      const { tree } = await renderEditor();

      const texts = allText(tree);
      expect(has(tree, 'text-save-hint')).toBe(false);
      expect(texts.indexOf(textOf(tree, 'btn-save-drill'))).toBe(
        texts.indexOf('Add step') + 1,
      );
    });

    it('adds no line above the save button for a drill with steps but no name', async () => {
      const { tree } = await renderEditor();

      await addSteps(tree, 1);

      expect(has(tree, 'text-save-hint')).toBe(false);
      expect(allText(tree)).not.toContain('Name the drill to save.');
    });

    it('adds no line above the save button for a named drill with no steps', async () => {
      const { tree } = await renderEditor();

      await type(tree, 'input-drill-name', 'Bill Drill');

      expect(has(tree, 'text-save-hint')).toBe(false);
      expect(allText(tree)).not.toContain('Add at least one step to save.');
    });

    it('stores nothing when pressed before the drill is ready', async () => {
      const { tree, currentRoute } = await renderEditor();
      await type(tree, 'input-drill-name', 'Bill Drill');

      await press(tree, 'btn-save-drill');
      await settle();

      expect(currentRoute()?.name).toBe('SequenceEditor');
      expect(await loadDrills()).toEqual([]);
    });
  });

  describe('creating a drill', () => {
    /** Name a new drill and give it a draw and two shots. */
    const buildBillDrill = async (tree: ReactTestRenderer, name: string) => {
      await type(tree, 'input-drill-name', name);
      await addSteps(tree, 3);
    };

    it('stores it and goes back to the drills', async () => {
      const { tree, currentRoute } = await renderEditor();
      await buildBillDrill(tree, 'Bill Drill');
      await choosePreset(tree, 0, '1.5');
      await typeCustomPar(tree, 2, '0.25');
      await press(tree, 'btn-par-custom-set');

      await press(tree, 'btn-save-drill');
      await settle();

      expect(currentRoute()?.name).toBe('Drills');
      expect(await loadDrills()).toMatchObject([
        {
          name: 'Bill Drill',
          steps: [
            { type: 'draw', par: 1.5 },
            { type: 'shot' },
            { type: 'shot', par: 0.25 },
          ],
        },
      ]);
    });

    it('works out the total par and the shot count', async () => {
      const { tree } = await renderEditor();
      await buildBillDrill(tree, 'Bill Drill');
      await choosePreset(tree, 0, '1.5');
      await choosePreset(tree, 1, '0.5');
      await choosePreset(tree, 2, '0.5');

      await press(tree, 'btn-save-drill');
      await settle();

      const [stored] = await loadDrills();
      expect(stored.totalPar).toBe(2.5);
      expect(stored.shotCount).toBe(2);
    });

    it('leaves the total par out when a step is untimed', async () => {
      const { tree } = await renderEditor();
      await buildBillDrill(tree, 'Bill Drill');
      await choosePreset(tree, 0, '1.5');

      await press(tree, 'btn-save-drill');
      await settle();

      const [stored] = await loadDrills();
      expect(stored.totalPar).toBeNull();
      expect(stored.shotCount).toBe(2);
    });

    it('stores the name without the spaces around it', async () => {
      const { tree } = await renderEditor();
      await buildBillDrill(tree, '  Bill Drill ');

      await press(tree, 'btn-save-drill');
      await settle();

      expect((await loadDrills()).map(drill => drill.name)).toEqual([
        'Bill Drill',
      ]);
    });

    it('tells a screen reader the drill was created', async () => {
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});
      const { tree } = await renderEditor();
      await buildBillDrill(tree, 'Bill Drill');

      await press(tree, 'btn-save-drill');
      await settle();

      expect(announce).toHaveBeenLastCalledWith('Created Bill Drill');
    });

    it('reads "Saving…" and cannot be pressed while it is stored', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockImplementationOnce(() => new Promise<Drill>(() => {}));
      const { tree, currentRoute } = await renderEditor();
      await buildBillDrill(tree, 'Bill Drill');

      await press(tree, 'btn-save-drill');

      expect(textOf(tree, 'btn-save-drill')).toBe('Saving…');
      expect(spokenLabel(tree, 'btn-save-drill')).toBe('Saving…');
      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
      expect(currentRoute()?.name).toBe('SequenceEditor');
    });

    it('takes no more changes once it is being stored', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockImplementationOnce(() => new Promise<Drill>(() => {}));
      const { tree } = await renderEditor();
      await buildBillDrill(tree, 'Bill Drill');
      await press(tree, 'btn-save-drill');

      await press(tree, 'btn-add-step');
      await press(tree, 'btn-remove-step-0');
      await chooseType(tree, 1, 'reload');

      expect(first(tree, 'input-drill-name').props.editable).toBe(false);
      expect(stepTypes(tree)).toEqual(['Draw', 'Shot', 'Shot']);
    });

    it('stores one drill when the button is pressed twice', async () => {
      const { tree } = await renderEditor();
      await buildBillDrill(tree, 'Bill Drill');
      const { onPress } = withProp(tree, 'btn-save-drill', 'onPress').props;

      // Both from the same render, as two taps before a redraw would be.
      await act(async () => {
        onPress();
        onPress();
      });
      await settle();

      expect(await loadDrills()).toHaveLength(1);
    });
  });

  describe('a save that fails', () => {
    const buildDrill = async (tree: ReactTestRenderer) => {
      await type(tree, 'input-drill-name', 'Bill Drill');
      await addSteps(tree, 2);
    };

    it('stays on the editor and says the drill was not saved', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockRejectedValueOnce(
          new DrillStorageError('Failed to save drill', 'STORAGE_FAILURE'),
        );
      const { tree, currentRoute } = await renderEditor();
      await buildDrill(tree);

      await press(tree, 'btn-save-drill');
      await settle();

      expect(currentRoute()?.name).toBe('SequenceEditor');
      expect(textOf(tree, 'text-drill-save-error')).toBe(
        'Could not save the drill. Try again.',
      );
      expect(await loadDrills()).toEqual([]);
    });

    it('says so just above the save button, without scrolling away', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockRejectedValueOnce(
          new DrillStorageError('Failed to save drill', 'STORAGE_FAILURE'),
        );
      const { tree } = await renderEditor();
      await buildDrill(tree);
      const scrollTo = watchScroll(tree);

      await press(tree, 'btn-save-drill');
      await settle();

      const texts = allText(tree);
      expect(texts.indexOf(textOf(tree, 'btn-save-drill'))).toBe(
        texts.indexOf(textOf(tree, 'text-drill-save-error')) + 1,
      );
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('does not scroll while the drill is only being edited', async () => {
      const { tree } = await renderEditor();
      const scrollTo = watchScroll(tree);

      await buildDrill(tree);

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('keeps what was built and saves it on the next try', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockRejectedValueOnce(
          new DrillStorageError('Failed to save drill', 'STORAGE_FAILURE'),
        );
      const { tree, currentRoute } = await renderEditor();
      await buildDrill(tree);
      await press(tree, 'btn-save-drill');
      await settle();

      expect(first(tree, 'input-drill-name').props.value).toBe('Bill Drill');
      expect(stepTypes(tree)).toEqual(['Draw', 'Shot']);
      expect(spokenLabel(tree, 'btn-save-drill')).toBe('Save drill');
      expect(isDisabled(tree, 'btn-save-drill')).toBe(false);

      await press(tree, 'btn-save-drill');
      await settle();

      expect(currentRoute()?.name).toBe('Drills');
      expect((await loadDrills()).map(drill => drill.name)).toEqual([
        'Bill Drill',
      ]);
    });

    it('takes the message away while it tries again', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockRejectedValueOnce(
          new DrillStorageError('Failed to save drill', 'STORAGE_FAILURE'),
        )
        .mockImplementationOnce(() => new Promise<Drill>(() => {}));
      const { tree } = await renderEditor();
      await buildDrill(tree);
      await press(tree, 'btn-save-drill');
      await settle();

      await press(tree, 'btn-save-drill');

      expect(has(tree, 'text-drill-save-error')).toBe(false);
    });

    it('says to check the drill when the service turns it down', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockRejectedValueOnce(
          new DrillStorageError('Step 1 has an unknown type', 'INVALID_INPUT'),
        );
      const { tree } = await renderEditor();
      await buildDrill(tree);

      await press(tree, 'btn-save-drill');
      await settle();

      expect(textOf(tree, 'text-drill-save-error')).toBe(
        'This drill cannot be saved as it is. Check its name and steps, then try again.',
      );
    });

    it('does not show the service’s own wording', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockRejectedValueOnce(
          new DrillStorageError('Failed to save drill', 'STORAGE_FAILURE'),
        );
      const { tree } = await renderEditor();
      await buildDrill(tree);

      await press(tree, 'btn-save-drill');
      await settle();

      expect(allText(tree)).not.toContain('Failed to save drill');
    });

    it('announces the failure to a screen reader', async () => {
      jest
        .spyOn(DrillStorageService, 'save')
        .mockRejectedValueOnce(
          new DrillStorageError('Failed to save drill', 'STORAGE_FAILURE'),
        );
      const { tree } = await renderEditor();
      await buildDrill(tree);

      await press(tree, 'btn-save-drill');
      await settle();

      expect(
        withProp(tree, 'text-drill-save-error', 'accessibilityLiveRegion').props
          .accessibilityLiveRegion,
      ).toBe('polite');
    });
  });

  it('goes back once however often back is pressed', async () => {
    const { tree, currentRoute } = await renderEditor();
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});

    await act(async () => {
      const onBack = withProp(tree, 'btn-back', 'onPress').props.onPress;
      onBack();
      onBack();
    });

    expect(currentRoute()?.name).toBe('Drills');
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('names its back link for the Drills list', async () => {
    const { tree } = await renderEditor();

    expect(withProp(tree, 'btn-back', 'onPress').props.accessibilityLabel).toBe(
      'Back to Drills',
    );
  });

  it('goes back from the header', async () => {
    const { tree, currentRoute } = await renderEditor();

    await press(tree, 'btn-back');

    expect(currentRoute()?.name).toBe('Drills');
  });

  describe('a saved drill', () => {
    it('says it is loading until storage answers', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const { tree } = mountEditor(drill.id);

      expect(has(tree, 'text-editor-loading')).toBe(true);
      expect(allText(tree)).toContain('Edit drill');
      expect(has(tree, 'input-drill-name')).toBe(false);
      expect(has(tree, 'btn-save-drill')).toBe(false);

      await settle();

      expect(has(tree, 'text-editor-loading')).toBe(false);
      expect(has(tree, 'input-drill-name')).toBe(true);
    });

    it('opens on its name, steps and pars', async () => {
      const drill = await saveDrill(BILL_DRILL);

      const { tree } = await renderEditor(drill.id);

      expect(allText(tree)).toContain('Edit drill');
      expect(first(tree, 'input-drill-name').props.value).toBe('Bill Drill');
      expect(stepTypes(tree)).toEqual(['Draw', 'Shot', 'Shot']);
      expect(stepPars(tree)).toEqual(['1.50s', '0.25s', '0.20s']);
      expect(subtitle(tree)).toBe('3 steps · 2 shots · Par 1.95s');
      expect(textOf(tree, 'text-preview')).toBe(
        'Draw (1.50s)  →  Shot 1 (0.25s)  →  Shot 2 (0.20s)',
      );
    });

    it('shows no par hint, and no save line once its name is cleared', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const { tree } = await renderEditor(drill.id);

      await type(tree, 'input-drill-name', '');

      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
      expect(has(tree, 'text-save-hint')).toBe(false);
      expect(allText(tree).some(text => text.startsWith('Tap a par'))).toBe(
        false,
      );
    });

    it('still says when its name is too long, and why Save is grey', async () => {
      const drill = await saveDrill(BILL_DRILL);
      // Storage refuses such a name, so only a faked read can hand one over.
      jest.spyOn(DrillStorageService, 'loadById').mockResolvedValueOnce({
        ...drill,
        name: 'x'.repeat(MAX_DRILL_NAME_LENGTH + 1),
      });
      const note = `Use ${MAX_DRILL_NAME_LENGTH} characters or fewer for the name.`;

      const { tree } = await renderEditor(drill.id);

      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
      expect(textOf(tree, 'text-save-hint')).toBe(note);
      expect(
        byTestId(tree, 'btn-save-drill').find(
          node => node.props.accessibilityRole === 'button',
        )?.props.accessibilityHint,
      ).toBe(note);
    });

    it('still says when it has too many steps', async () => {
      const drill = await saveDrill(BILL_DRILL);
      // Storage refuses such a drill, so only a faked read can hand one over.
      jest.spyOn(DrillStorageService, 'loadById').mockResolvedValueOnce({
        ...drill,
        steps: Array.from({ length: MAX_DRILL_STEPS + 1 }, (_, i) => ({
          id: `step-${i}`,
          type: 'shot' as const,
        })),
      });

      const { tree } = await renderEditor(drill.id);

      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
      expect(textOf(tree, 'text-save-hint')).toBe(
        `A drill can have at most ${MAX_DRILL_STEPS} steps.`,
      );
    });

    it('leaves the total par out when a step is untimed', async () => {
      const drill = await saveDrill(MOZAMBIQUE);

      const { tree } = await renderEditor(drill.id);

      expect(subtitle(tree)).toBe('3 steps · 1 shot');
      expect(stepPars(tree)).toEqual(['1.50s', '+ par', '+ par']);
    });

    it('reads Save changes, and can be saved as it stands', async () => {
      const drill = await saveDrill(BILL_DRILL);

      const { tree } = await renderEditor(drill.id);

      expect(textOf(tree, 'btn-save-drill')).toBe('Save changes');
      expect(spokenLabel(tree, 'btn-save-drill')).toBe('Save changes');
      expect(isDisabled(tree, 'btn-save-drill')).toBe(false);
    });

    it('can be edited like a new one', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const { tree } = await renderEditor(drill.id);

      await press(tree, 'btn-remove-step-2');
      await addSteps(tree, 1);
      await chooseType(tree, 2, 'holster');
      await choosePreset(tree, 0, '2');

      expect(stepTypes(tree)).toEqual(['Draw', 'Shot', 'Holster']);
      expect(stepPars(tree)).toEqual(['2.00s', '0.25s', '+ par']);
    });

    it('leaves the stored drill alone when left without saving', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const { tree, currentRoute } = await renderEditor(drill.id);

      await type(tree, 'input-drill-name', 'Renamed');
      await press(tree, 'btn-remove-step-0');
      await press(tree, 'btn-back');
      await settle();

      expect(currentRoute()?.name).toBe('Drills');
      expect(await loadDrillById(drill.id)).toEqual(drill);
    });

    it('saves the changes to that drill and goes back', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const { tree, currentRoute } = await renderEditor(drill.id);

      await type(tree, 'input-drill-name', 'Bill Drill, slow');
      await press(tree, 'btn-remove-step-2');
      await choosePreset(tree, 0, '2');
      await press(tree, 'btn-save-drill');
      await settle();

      expect(currentRoute()?.name).toBe('Drills');
      const stored = await loadDrills();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        id: drill.id,
        name: 'Bill Drill, slow',
        steps: [
          { id: drill.steps[0].id, type: 'draw', par: 2 },
          { id: drill.steps[1].id, type: 'shot', par: 0.25 },
        ],
        totalPar: 2.25,
        shotCount: 1,
        createdAt: drill.createdAt,
      });
    });

    it('drops the total par once a step is left untimed', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const { tree } = await renderEditor(drill.id);

      await addSteps(tree, 1);
      await press(tree, 'btn-save-drill');
      await settle();

      const stored = await loadDrillById(drill.id);
      expect(stored?.totalPar).toBeNull();
      expect(stored?.shotCount).toBe(3);
    });

    it('tells a screen reader the drill was saved', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});
      const { tree } = await renderEditor(drill.id);

      await press(tree, 'btn-save-drill');
      await settle();

      expect(announce).toHaveBeenLastCalledWith('Saved Bill Drill');
    });

    it('reads "Saving…" while the changes are stored', async () => {
      const drill = await saveDrill(BILL_DRILL);
      jest
        .spyOn(DrillStorageService, 'update')
        .mockImplementationOnce(() => new Promise<Drill>(() => {}));
      const { tree } = await renderEditor(drill.id);

      await press(tree, 'btn-save-drill');

      expect(textOf(tree, 'btn-save-drill')).toBe('Saving…');
      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
    });

    it('says so when the drill was deleted before it was saved', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const { tree, currentRoute } = await renderEditor(drill.id);
      await deleteDrillById(drill.id);

      await type(tree, 'input-drill-name', 'Renamed');
      await press(tree, 'btn-save-drill');
      await settle();

      expect(currentRoute()?.name).toBe('SequenceEditor');
      expect(textOf(tree, 'text-drill-save-error')).toBe(
        'This drill is no longer saved on this device, so it cannot be changed.',
      );
      expect(await loadDrills()).toEqual([]);
    });

    it('cannot be saved again once the drill is known to be gone', async () => {
      const drill = await saveDrill(BILL_DRILL);
      const { tree } = await renderEditor(drill.id);
      await deleteDrillById(drill.id);
      await type(tree, 'input-drill-name', 'Renamed');
      await press(tree, 'btn-save-drill');
      await settle();

      await type(tree, 'input-drill-name', 'Renamed again');

      expect(has(tree, 'text-drill-save-error')).toBe(true);
      expect(isDisabled(tree, 'btn-save-drill')).toBe(true);
    });

    it('drops a failure message once the drill is edited', async () => {
      const drill = await saveDrill(BILL_DRILL);
      jest
        .spyOn(DrillStorageService, 'update')
        .mockRejectedValueOnce(
          new DrillStorageError('Failed to update drill', 'STORAGE_FAILURE'),
        );
      const { tree } = await renderEditor(drill.id);
      await press(tree, 'btn-save-drill');
      await settle();
      expect(has(tree, 'text-drill-save-error')).toBe(true);

      await type(tree, 'input-drill-name', 'Renamed');

      expect(has(tree, 'text-drill-save-error')).toBe(false);
      expect(isDisabled(tree, 'btn-save-drill')).toBe(false);
    });

    it('says the changes were not saved when storage fails', async () => {
      const drill = await saveDrill(BILL_DRILL);
      jest
        .spyOn(DrillStorageService, 'update')
        .mockRejectedValueOnce(
          new DrillStorageError('Failed to update drill', 'STORAGE_FAILURE'),
        );
      const { tree, currentRoute } = await renderEditor(drill.id);

      await type(tree, 'input-drill-name', 'Renamed');
      await press(tree, 'btn-save-drill');
      await settle();

      expect(currentRoute()?.name).toBe('SequenceEditor');
      expect(textOf(tree, 'text-drill-save-error')).toBe(
        'Could not save your changes. Try again.',
      );
      expect(first(tree, 'input-drill-name').props.value).toBe('Renamed');
      expect(await loadDrillById(drill.id)).toEqual(drill);
    });

    it('still shows a step type the editor no longer offers', async () => {
      const drill = await saveDrill(EL_PRESIDENTE);

      const { tree } = await renderEditor(drill.id);

      expect(stepTypes(tree)).toEqual(['Shot', 'Transition', 'Shot']);
      expect(textOf(tree, 'text-preview')).toBe(
        'Shot 1 (0.30s)  →  Transition (0.40s)  →  Shot 2 (0.30s)',
      );
    });

    it('offers that type only on the step that already has it', async () => {
      const drill = await saveDrill(EL_PRESIDENTE);
      const { tree } = await renderEditor(drill.id);

      await press(tree, 'select-step-1');
      expect(offeredTypes(tree)).toEqual([
        'shot',
        'reload',
        'rack',
        'holster',
        'transition',
      ]);

      await press(tree, 'select-step-0');
      expect(offeredTypes(tree)).not.toContain('transition');
    });

    it('starts over when pointed at another drill', async () => {
      const opened = await saveDrill(BILL_DRILL);
      const second = await saveDrill(MOZAMBIQUE);
      const { tree, openDrill } = await renderEditor(opened.id);
      await type(tree, 'input-drill-name', 'Half-typed');
      await addSteps(tree, 4);

      await openDrill(second.id);

      expect(first(tree, 'input-drill-name').props.value).toBe('Mozambique');
      expect(stepTypes(tree)).toEqual(['Draw', 'Shot', 'Holster']);
    });
  });

  describe('a saved drill that cannot be shown', () => {
    const failure = () =>
      new DrillStorageError('Failed to load drill', 'STORAGE_FAILURE');

    it('says the drill is gone when it is not stored', async () => {
      const { tree, currentRoute } = await renderEditor('no-such-drill');

      expect(has(tree, 'state-editor-missing')).toBe(true);
      expect(textsUnder(first(tree, 'state-editor-missing'))).toContain(
        'Drill not found',
      );
      expect(has(tree, 'input-drill-name')).toBe(false);
      expect(has(tree, 'btn-save-drill')).toBe(false);

      await pressLabelled(tree, 'Back to drills');

      expect(currentRoute()?.name).toBe('Drills');
    });

    it('treats a stored entry that cannot be read as gone', async () => {
      await AsyncStorage.setItem(
        `@BrassCount:${DrillStorageService.namespace}:${DrillStorageService.version}:broken`,
        '{not json',
      );

      const { tree } = await renderEditor('broken');

      expect(has(tree, 'state-editor-missing')).toBe(true);
    });

    it('treats an id that is not an id as gone, with no retry', async () => {
      const { tree } = await renderEditor('');

      expect(has(tree, 'state-editor-missing')).toBe(true);
      expect(tree.root.findAllByProps({ label: 'Try again' })).toHaveLength(0);
    });

    it('says so when storage fails, and recovers on retry', async () => {
      const drill = await saveDrill(BILL_DRILL);
      jest
        .spyOn(DrillStorageService, 'loadById')
        .mockRejectedValueOnce(failure());

      const { tree } = await renderEditor(drill.id);

      expect(has(tree, 'state-editor-error')).toBe(true);
      expect(has(tree, 'state-editor-missing')).toBe(false);
      expect(has(tree, 'input-drill-name')).toBe(false);
      expect(has(tree, 'btn-save-drill')).toBe(false);

      await pressLabelled(tree, 'Try again');

      expect(has(tree, 'state-editor-error')).toBe(false);
      expect(first(tree, 'input-drill-name').props.value).toBe('Bill Drill');
    });

    it('says it is loading again while a retry is read', async () => {
      let answer: (drill: Drill | null) => void = () => {};
      jest
        .spyOn(DrillStorageService, 'loadById')
        .mockRejectedValueOnce(failure())
        .mockImplementationOnce(
          () =>
            new Promise<Drill | null>(resolve => {
              answer = resolve;
            }),
        );
      const { tree } = await renderEditor('some-drill');

      await pressLabelled(tree, 'Try again');

      expect(has(tree, 'text-editor-loading')).toBe(true);
      expect(has(tree, 'state-editor-error')).toBe(false);

      await act(async () => {
        answer(null);
      });

      expect(has(tree, 'state-editor-missing')).toBe(true);
    });

    it('announces the failure to a screen reader', async () => {
      jest
        .spyOn(DrillStorageService, 'loadById')
        .mockRejectedValueOnce(failure());

      const { tree } = await renderEditor('some-drill');

      const announced = tree.root.findAllByProps({
        accessibilityLiveRegion: 'polite',
      });
      expect(announced.flatMap(textsUnder)).toContain(
        'Could not load this drill',
      );
    });

    it('ignores the first drill when it answers after a second was opened', async () => {
      const slow = await saveDrill(BILL_DRILL);
      const quick = await saveDrill(MOZAMBIQUE);
      let answerSlow: (loaded: Drill | null) => void = () => {};
      jest
        .spyOn(DrillStorageService, 'loadById')
        .mockImplementationOnce(
          () =>
            new Promise<Drill | null>(resolve => {
              answerSlow = resolve;
            }),
        )
        .mockResolvedValueOnce(quick);
      const { tree, openDrill } = mountEditor(slow.id);

      await openDrill(quick.id);
      await act(async () => {
        answerSlow(slow);
      });

      expect(first(tree, 'input-drill-name').props.value).toBe('Mozambique');
    });
  });
});
