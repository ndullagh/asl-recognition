After cloning, set up a virtual environment (in bash, that's "python -m venv .venv", and then "source .venv/Scripts/activate")

then install backend requirements with pip install -r requirements.txt

run frontend in /frontend folder with 'npm start'
run backend in a separate terminal in root folder with:
'python -m uvicorn backend:app --reload --port 8000'