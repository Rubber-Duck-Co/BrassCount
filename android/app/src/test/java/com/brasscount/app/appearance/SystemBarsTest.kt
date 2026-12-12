package com.brasscount.app.appearance

import android.content.res.Configuration
import android.os.Build
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SystemBarsTest {

  @Test
  fun `a night configuration is night`() {
    assertTrue(isNightUiMode(Configuration.UI_MODE_NIGHT_YES))
  }

  @Test
  fun `a day configuration is not night`() {
    assertFalse(isNightUiMode(Configuration.UI_MODE_NIGHT_NO))
  }

  @Test
  fun `an undefined night mode is not night`() {
    assertFalse(isNightUiMode(Configuration.UI_MODE_NIGHT_UNDEFINED))
  }

  @Test
  fun `the navigation bar follows the theme from Android 10`() {
    assertTrue(navigationBarFollowsTheme(Build.VERSION_CODES.Q))
    assertTrue(navigationBarFollowsTheme(Build.VERSION_CODES.TIRAMISU))
    assertTrue(navigationBarFollowsTheme(Build.VERSION_CODES.UPSIDE_DOWN_CAKE))
    assertTrue(navigationBarFollowsTheme(Build.VERSION_CODES.VANILLA_ICE_CREAM))
    assertTrue(navigationBarFollowsTheme(Build.VERSION_CODES.BAKLAVA))
  }

  @Test
  fun `below Android 10 the navigation bar keeps React Native's scrim`() {
    assertFalse(navigationBarFollowsTheme(Build.VERSION_CODES.P))
    assertFalse(navigationBarFollowsTheme(Build.VERSION_CODES.O))
    assertFalse(navigationBarFollowsTheme(Build.VERSION_CODES.N))
  }

  @Test
  fun `the device type bits do not change the answer`() {
    assertTrue(
      isNightUiMode(Configuration.UI_MODE_TYPE_NORMAL or Configuration.UI_MODE_NIGHT_YES)
    )
    assertFalse(
      isNightUiMode(Configuration.UI_MODE_TYPE_NORMAL or Configuration.UI_MODE_NIGHT_NO)
    )
  }
}
