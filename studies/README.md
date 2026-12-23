# Beat Croc study packs

Upload JSON study packs exported by `study-importer.html` into this folder.

The trainer page automatically discovers every `.json` file in this folder through the public GitHub Contents API. You do not need to edit a manifest file.

Each PNG imported on the Import moves page becomes one line in the JSON pack. The pack stores the selected color, mainline SAN moves, and bracketed sideline variations. The PNG image itself is only used as the OCR source and is not embedded in the JSON.

Keep the JSON packs in this folder on the `main` branch. After GitHub Pages has the latest site files, open `study-trainer.html` and click **Reload repository lines** to refresh the list.
