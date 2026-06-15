import json
import os
import uuid
from flask import Flask, jsonify, request, render_template, send_from_directory

app = Flask(__name__)
DATA_DIR = os.path.join(os.path.dirname(__file__), 'data')
os.makedirs(DATA_DIR, exist_ok=True)


def notebook_path(nb_id):
    safe = nb_id.replace('/', '').replace('..', '')
    return os.path.join(DATA_DIR, f'{safe}.json')


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/api/notebooks', methods=['GET'])
def list_notebooks():
    notebooks = []
    for f in os.listdir(DATA_DIR):
        if f.endswith('.json'):
            try:
                with open(os.path.join(DATA_DIR, f)) as fh:
                    nb = json.load(fh)
                    notebooks.append({'id': nb['id'], 'name': nb['name'], 'updated': nb.get('updated', '')})
            except Exception:
                pass
    notebooks.sort(key=lambda x: x.get('updated', ''), reverse=True)
    return jsonify(notebooks)


@app.route('/api/notebooks', methods=['POST'])
def create_notebook():
    data = request.json or {}
    nb_id = str(uuid.uuid4())
    nb = {
        'id': nb_id,
        'name': data.get('name', 'Untitled Notebook'),
        'pages': [{'id': str(uuid.uuid4()), 'name': 'Page 1', 'strokes': []}],
        'updated': _now()
    }
    with open(notebook_path(nb_id), 'w') as f:
        json.dump(nb, f)
    return jsonify(nb), 201


@app.route('/api/notebooks/<nb_id>', methods=['GET'])
def get_notebook(nb_id):
    path = notebook_path(nb_id)
    if not os.path.exists(path):
        return jsonify({'error': 'not found'}), 404
    with open(path) as f:
        return jsonify(json.load(f))


@app.route('/api/notebooks/<nb_id>', methods=['PUT'])
def save_notebook(nb_id):
    path = notebook_path(nb_id)
    data = request.json
    if not data:
        return jsonify({'error': 'no data'}), 400
    data['updated'] = _now()
    with open(path, 'w') as f:
        json.dump(data, f)
    return jsonify({'ok': True})


@app.route('/api/notebooks/<nb_id>', methods=['DELETE'])
def delete_notebook(nb_id):
    path = notebook_path(nb_id)
    if os.path.exists(path):
        os.remove(path)
    return jsonify({'ok': True})


def _now():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()


if __name__ == '__main__':
    app.run(debug=True, host='0.0.0.0')
