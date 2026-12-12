package com.brasscount.app.appearance

import android.content.res.Configuration
import android.os.Build
import android.view.Window
import androidx.annotation.ChecksSdkIntAtLeast
import androidx.core.view.WindowInsetsControllerCompat

/** Whether [uiMode] (a [Configuration.uiMode]) is in night mode. */
internal fun isNightUiMode(uiMode: Int): Boolean =
  (uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

/**
 * Whether the navigation bar shows the app's theme on Android [sdkInt], so its buttons have to
 * follow the theme too. The app draws edge to edge on every version (`edgeToEdgeEnabled`). From
 * Android 10 React Native makes the bar transparent and `AppTheme` turns the system scrim off.
 * Below that, React Native paints its own translucent scrim and picks matching buttons once, when
 * the window is created; recolouring that scrim would need `Window.setNavigationBarColor`,
 * deprecated in Android 15, so the app leaves it alone.
 */
internal fun navigationBarFollowsTheme(sdkInt: Int): Boolean = sdkInt >= Build.VERSION_CODES.Q

/** [navigationBarFollowsTheme] on this device, in a form lint reads as an SDK check. */
@ChecksSdkIntAtLeast(api = Build.VERSION_CODES.Q)
private fun navigationBarFollowsTheme(): Boolean = navigationBarFollowsTheme(Build.VERSION.SDK_INT)

/**
 * Lets the navigation bar show the theme JS draws and keeps its buttons readable on it.
 *
 * Edge to edge, the tab bar paints the theme's background under the navigation bar. React Native
 * leaves the system's contrast scrim on over 3-button navigation and picks its light or dark
 * variant once, when the activity is created. A theme change only switches the night mode in place
 * (the activity handles `uiMode`), so that scrim would keep the launch theme's colour. With the
 * scrim off the bar shows the tab bar, and the buttons follow [uiMode]: dark on a light theme,
 * light on a dark one.
 *
 * `AppTheme` also sets `enforceNavigationBarContrast` to false. React Native re-reads that
 * attribute whenever it updates a Modal's window, so turning the scrim off here alone would not
 * last for a sheet.
 *
 * Does nothing where the bar keeps React Native's scrim ([navigationBarFollowsTheme]): the scrim
 * keeps the launch theme's colour, so buttons that followed a later theme change would vanish.
 */
internal fun Window.applyNavigationBarAppearance(uiMode: Int) {
  if (!navigationBarFollowsTheme()) {
    return
  }
  isNavigationBarContrastEnforced = false
  WindowInsetsControllerCompat(this, decorView).isAppearanceLightNavigationBars =
    !isNightUiMode(uiMode)
}
