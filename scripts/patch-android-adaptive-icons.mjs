import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const ROOT = process.cwd()
const adaptiveDirectory = path.join(
  ROOT,
  'android/app/src/main/res/mipmap-anydpi-v26',
)
const drawableDirectory = path.join(ROOT, 'android/app/src/main/res/drawable')

const adaptiveIcon = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground>
        <inset android:drawable="@mipmap/ic_launcher_foreground" android:inset="16.7%" />
    </foreground>
    <monochrome>
        <inset android:drawable="@drawable/ic_launcher_monochrome" android:inset="16.7%" />
    </monochrome>
</adaptive-icon>
`

const monochromeVector = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="64"
    android:viewportHeight="64">
    <path
        android:fillColor="#FFFFFFFF"
        android:fillType="evenOdd"
        android:pathData="M32,6A26,26 0,1 1,31.99,6ZM32,13A19,19 0,1 0,32,51A19,19 0,1 0,32,13Z" />
    <path
        android:fillColor="#FFFFFFFF"
        android:fillType="evenOdd"
        android:pathData="M32,16C24.3,16 19,21.5 19,29V39C19,45.6 24.2,50 30.2,50H33.8C39.8,50 45,45.6 45,39V29C45,21.5 39.7,16 32,16ZM22.5,29L28.5,30L31,34.5L27.5,34L25,31.8L22.5,31ZM41.5,29L35.5,30L33,34.5L36.5,34L39,31.8L41.5,31Z" />
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M4,38.5C18,49.8 40.5,52.8 58.5,27.5L62,31.5C44.5,58 18,59.5 3.2,44.2C1.6,42.6 2,40.2 4,38.5Z" />
</vector>
`

await Promise.all([
  mkdir(adaptiveDirectory, { recursive: true }),
  mkdir(drawableDirectory, { recursive: true }),
])

await Promise.all([
  writeFile(path.join(adaptiveDirectory, 'ic_launcher.xml'), adaptiveIcon),
  writeFile(path.join(adaptiveDirectory, 'ic_launcher_round.xml'), adaptiveIcon),
  writeFile(
    path.join(drawableDirectory, 'ic_launcher_monochrome.xml'),
    monochromeVector,
  ),
])

console.log('Added full-bleed background and monochrome layer to Android adaptive icons')
