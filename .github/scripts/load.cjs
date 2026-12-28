// Loads every node and credential that package.json declares, the way n8n does: it requires the
// built file and creates the class that the file is named after.
const { basename, resolve } = require("node:path");

const root = resolve(__dirname, "../..");
const { nodes = [], credentials = [] } = require(resolve(root, "package.json")).n8n;

for (const file of [...nodes, ...credentials]) {
  const className = basename(file).split(".")[0];
  const instance = new (require(resolve(root, file))[className])();
  const { name } = instance.description ?? instance;
  if (!name) throw new Error(`${file}: ${className} has no name`);
  console.log(`Node ${process.version}: loaded ${name} from ${file}`);
}
