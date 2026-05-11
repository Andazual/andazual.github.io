Araucaria Atlas — First Draft

This folder contains a portable browser prototype built from the uploaded raw PBDB CSV.
It is a research draft only. No taxonomic cleaning, synonym review, or confidence scoring
has been applied beyond minimal field reshaping.

Contents
- index.html          main page
- styles.css          styles
- app.js              interactivity
- data/records.json   simplified JSON derived from the uploaded PBDB file
- data/records_simplified.csv
- data/summary.json
- run_local_server.bat
- run_local_server.sh

How to run
Option 1 (recommended)
1. Make sure Python is installed.
2. Open this folder.
3. Run:
   - Windows: double-click run_local_server.bat
   - Mac/Linux: ./run_local_server.sh
4. Open your browser at:
   http://localhost:8000

Option 2
From a terminal inside this folder, run:
python -m http.server 8000

Important
- This first draft uses a graticule map rather than a full cartographic basemap.
- It is meant to test the data structure and the modern/paleo coordinate toggle.
- For the paper, the next step is to curate the occurrences, assign confidence, and separate
  secure Araucaria records from doubtful or excluded records.
