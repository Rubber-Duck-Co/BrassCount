import { useEffect, useState } from 'react';

import { Keyboard } from 'react-native';

/**
 * How much room a screen has to leave for the on-screen keyboard, in dp, or 0
 * while it is closed. The app draws edge to edge on every Android version
 * (`edgeToEdgeEnabled`), so the system no longer shrinks the window for the
 * keyboard (`adjustResize` has no effect): a screen has to leave that room
 * itself or the controls under the keyboard cannot be scrolled into view.
 */
export const useKeyboardHeight = (): number => {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', event =>
      setHeight(event.endCoordinates.height),
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () => setHeight(0));

    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  return height;
};
