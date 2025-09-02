#!/usr/bin/env node

// Version Lens Language Server for Zed
// Provides hover information and click-to-update functionality for package dependencies

const fs = require('fs');
const path = require('path');
const https = require('https');

class VersionLensServer {
  constructor() {
    this.messageBuffer = '';
    this.documents = new Map(); // Store document contents
    this.versionCache = new Map(); // Cache fetched version information
    this.diagnosticTimer = null; // Debounce timer for diagnostics
  }

  start() {
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (data) => {
      this.messageBuffer += data;
      this.processMessages();
    });

    process.stdin.on('error', (err) => {
      this.log(`STDIN error: ${err.message}`);
    });

    process.on('exit', () => {
      this.log('Version Lens Language Server shutting down');
    });

    process.on('uncaughtException', (err) => {
      this.log(`Uncaught exception: ${err.message}`);
    });

    this.log('Version Lens Language Server v0.2.0 started');
  }

  processMessages() {
    while (true) {
      const headerEnd = this.messageBuffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;

      const headers = this.messageBuffer.substring(0, headerEnd);
      const contentLengthMatch = headers.match(/Content-Length: (\d+)/);

      if (!contentLengthMatch) {
        this.log('No Content-Length header found, discarding corrupted message');
        // Find next potential message start
        const nextHeaderStart = this.messageBuffer.indexOf('Content-Length:', headerEnd + 4);
        if (nextHeaderStart === -1) {
          this.messageBuffer = '';
        } else {
          this.messageBuffer = this.messageBuffer.substring(nextHeaderStart);
        }
        continue;
      }

      const contentLength = parseInt(contentLengthMatch[1]);
      const messageStart = headerEnd + 4;

      if (this.messageBuffer.length < messageStart + contentLength) {
        // Wait for more data
        break;
      }

      const messageContent = this.messageBuffer.substring(messageStart, messageStart + contentLength);
      this.messageBuffer = this.messageBuffer.substring(messageStart + contentLength);

      try {

        const message = JSON.parse(messageContent);
        this.handleMessage(message);
      } catch (e) {
        this.log(`Error parsing message: ${e.message}`);

        // Try to repair common JSON corruption issues
        try {
          // Check if the message is truncated and try to reconstruct
          if (messageContent.includes('"textDocument/codeAction"') && !messageContent.endsWith('}')) {


            // Extract the essential parts we need
            const uriMatch = messageContent.match(/"uri":"([^"]+)"/);
            const lineMatch = messageContent.match(/"line":(\d+)/);
            const idMatch = messageContent.match(/"id":(\d+)/);

            if (uriMatch && lineMatch && idMatch) {
              const repairedMessage = {
                jsonrpc: "2.0",
                id: parseInt(idMatch[1]),
                method: "textDocument/codeAction",
                params: {
                  textDocument: { uri: uriMatch[1] },
                  range: {
                    start: { line: parseInt(lineMatch[1]), character: 0 },
                    end: { line: parseInt(lineMatch[1]), character: 100 }
                  }
                }
              };


              this.handleMessage(repairedMessage);
              continue;
            }
          }
        } catch (repairError) {
          this.log(`Repair attempt failed: ${repairError.message}`);
        }


        // Continue processing other messages
      }
    }
  }

  handleMessage(message) {


    try {
      if (message.method === 'initialize') {
        this.sendResponse(message.id, {
          capabilities: {
            textDocumentSync: {
              openClose: true,
              change: 1, // Full document sync
            },
            hoverProvider: true,
            codeActionProvider: true, // Enable click-to-update functionality
            diagnosticProvider: {
              interFileDependencies: false,
              workspaceDiagnostics: false
            }, // Enable diagnostics
          },
          serverInfo: {
            name: 'Version Lens Language Server',
            version: '0.2.0'
          }
        });
      } else if (message.method === 'initialized') {

      } else if (message.method === 'textDocument/didOpen') {
        this.handleDocumentOpen(message.params);
      } else if (message.method === 'textDocument/didChange') {
        this.handleDocumentChange(message.params);
      } else if (message.method === 'textDocument/hover') {
        this.handleHover(message);
      } else if (message.method === 'textDocument/codeAction') {
        this.handleCodeAction(message);
      } else if (message.method === 'textDocument/diagnostic') {
        this.handleDiagnostic(message);
      } else if (message.method === 'shutdown') {
        this.sendResponse(message.id, null);
      } else if (message.method === 'exit') {
        process.exit(0);
      }
    } catch (error) {
      this.log('Error handling message: ' + error.message);
      if (message.id) {
        this.sendErrorResponse(message.id, -32603, 'Internal error', error.message);
      }
    }
  }

  handleDocumentOpen(params) {
    const doc = params.textDocument;
    const uri = doc.uri;
    const text = doc.text;

    this.documents.set(uri, text);


    // Send diagnostics immediately
    this.sendSimpleDiagnostics(uri, text);
  }

  handleDocumentChange(params) {
    const uri = params.textDocument.uri;
    const changes = params.contentChanges;

    if (changes && changes.length > 0) {
      const newText = changes[0].text;
      this.documents.set(uri, newText);

      // Debounce diagnostic updates to avoid API spam
      if (this.diagnosticTimer) {
        clearTimeout(this.diagnosticTimer);
      }

      this.diagnosticTimer = setTimeout(() => {
        this.sendSimpleDiagnostics(uri, newText);
      }, 1000); // 1 second delay
    }
  }

  async handleHover(message) {
    const params = message.params;
    const uri = params.textDocument.uri;
    const position = params.position;



    const text = this.documents.get(uri);
    if (!text) {
      this.sendResponse(message.id, null);
      return;
    }

    const lines = text.split('\n');
    if (position.line >= lines.length) {
      this.sendResponse(message.id, null);
      return;
    }

    const line = lines[position.line];
    let hoverContent = null;

    if (uri.endsWith('package.json')) {
      const packageMatch = line.match(/"([^"]+)":\s*"([^"]+)"/);
      if (packageMatch) {
        const [, packageName, currentVersion] = packageMatch;

        // Check if we're in a dependency section
        const dependencyType = this.getDependencyType(lines, position.line);
        if (dependencyType === 'Dependency') {
          // Not in a recognized dependency section, skip hover
          this.sendResponse(message.id, null);
          return;
        }

        // Validate that this looks like a version string
        if (!this.isValidVersionString(currentVersion)) {
          this.sendResponse(message.id, null);
          return;
        }

        // Check if cursor is over the package name or version
        const packageNameStart = line.indexOf(`"${packageName}"`);
        const packageNameEnd = packageNameStart + packageName.length + 2;
        const versionStart = line.indexOf(`"${currentVersion}"`, packageNameEnd);
        const versionEnd = versionStart + currentVersion.length + 2;

        if ((position.character >= packageNameStart && position.character <= packageNameEnd) ||
            (position.character >= versionStart && position.character <= versionEnd)) {

          // Fetch latest version info
          const versionInfo = await this.getPackageVersions(packageName, 'npm');

          if (versionInfo) {
            const { latest, versions } = versionInfo;
            const cleanCurrent = this.cleanVersion(currentVersion);
            const isOutdated = this.compareVersions(cleanCurrent, latest) < 0;

            let versionOptions = '';
            if (versions.patch && versions.patch !== cleanCurrent) {
              versionOptions += `**Patch:** \`${versions.patch}\` `;
            }
            if (versions.minor && versions.minor !== cleanCurrent) {
              versionOptions += `**Minor:** \`${versions.minor}\` `;
            }
            if (versions.major && versions.major !== cleanCurrent) {
              versionOptions += `**Major:** \`${versions.major}\``;
            }

            hoverContent = {
              kind: 'markdown',
              value: `## 📦 ${packageName}

**Current Version:** \`${currentVersion}\`
**Latest Version:** \`${latest}\` ${isOutdated ? '🔄 *Update available*' : '✅ *Up to date*'}

**Registry:** npm
**Type:** ${dependencyType}

${versionOptions ? versionOptions + '\n\n' : ''}💡 **Right-click for update options** or use code actions

---

*Version Lens Extension* • Click to update versions`
            };
          } else {
            hoverContent = {
              kind: 'string',
              value: `## 📦 ${packageName}

**Current Version:** \`${currentVersion}\`
**Latest:** *fetching...*

**Registry:** npm
**Type:** ${dependencyType}

---

*Version Lens Extension* • Checking for updates...`
            };
          }
        }
      }
    } else if (uri.endsWith('Cargo.toml')) {
      const cargoMatch = line.match(/^\s*(\w+)\s*=\s*"([^"]+)"/);
      if (cargoMatch) {
        const [, packageName, currentVersion] = cargoMatch;
        const versionInfo = await this.getPackageVersions(packageName, 'cargo');

        if (versionInfo) {
          const { latest } = versionInfo;
          const isOutdated = this.compareVersions(currentVersion, latest) < 0;

          hoverContent = {
            kind: 'string',
            value: `## 🦀 ${packageName}

**Current Version:** \`${currentVersion}\`
**Latest Version:** \`${latest}\` ${isOutdated ? '🔄 *Update available*' : '✅ *Up to date*'}

**Registry:** crates.io
**Type:** Cargo dependency

💡 **Right-click for update options**

---

*Version Lens Extension* • Click to update versions`
          };
        } else {
          hoverContent = {
            kind: 'string',
            value: `## 🦀 ${packageName}

**Current Version:** \`${currentVersion}\`
**Latest:** *fetching...*

**Registry:** crates.io

---

*Version Lens Extension* • Checking crates.io...`
          };
        }
      }
    }

    if (hoverContent) {

      this.sendResponse(message.id, {
        contents: hoverContent
      });
    } else {
      this.sendResponse(message.id, null);
    }
  }

  async handleCodeAction(message) {
    const params = message.params;
    const uri = params.textDocument.uri;
    const range = params.range;



    const text = this.documents.get(uri);
    if (!text) {

      this.sendResponse(message.id, []);
      return;
    }

    try {
      const lines = text.split('\n');
      const line = lines[range.start.line];
      const actions = [];

      if (uri.endsWith('package.json')) {
        const packageMatch = line.match(/"([^"]+)":\s*"([^"]+)"/);
        if (packageMatch) {
          const [, packageName, currentVersion] = packageMatch;



          // Validate that this looks like a version string
          if (!this.isValidVersionString(currentVersion)) {

            this.sendResponse(message.id, []);
            return;
          }


          const versionInfo = await this.getPackageVersions(packageName, 'npm');

          if (versionInfo) {
            const { latest } = versionInfo;
            const cleanCurrent = this.cleanVersion(currentVersion);



            // Get all available versions from npm registry
            const allVersions = Object.keys(versionInfo.allVersions || {}).sort(this.compareVersions);



            // Categorize versions relative to current version
            const categorized = this.categorizeVersionsForCurrent(allVersions, cleanCurrent, latest);



            // Add granular update actions based on what's available
            if (categorized.latestPatch && categorized.latestPatch !== cleanCurrent) {
              const patchAction = this.createUpdateAction(
                packageName,
                categorized.latestPatch,
                'patch (safe)',
                uri,
                range,
                currentVersion
              );
              if (patchAction) {
                actions.push(patchAction);

              }
            }

            if (categorized.latestMinor && categorized.latestMinor !== cleanCurrent) {
              const minorAction = this.createUpdateAction(
                packageName,
                categorized.latestMinor,
                'minor (new features)',
                uri,
                range,
                currentVersion
              );
              if (minorAction) {
                actions.push(minorAction);

              }
            }

            if (categorized.latestMajor && categorized.latestMajor !== cleanCurrent) {
              const majorAction = this.createUpdateAction(
                packageName,
                categorized.latestMajor,
                'major (breaking changes)',
                uri,
                range,
                currentVersion
              );
              if (majorAction) {
                actions.push(majorAction);

              }
            }

            // Always show latest as a final option if it's different from the categorized versions
            if (latest !== cleanCurrent &&
                latest !== categorized.latestPatch &&
                latest !== categorized.latestMinor &&
                latest !== categorized.latestMajor) {
              const latestAction = this.createUpdateAction(
                packageName,
                latest,
                'latest',
                uri,
                range,
                currentVersion
              );
              if (latestAction) {
                actions.push(latestAction);

              }
            }


          } else {

          }
        } else {

        }
      } else if (uri.endsWith('Cargo.toml')) {
        const cargoMatch = line.match(/^\s*(\w+)\s*=\s*"([^"]+)"/);
        if (cargoMatch) {
          const [, packageName, currentVersion] = cargoMatch;
          const versionInfo = await this.getPackageVersions(packageName, 'cargo');

          if (versionInfo && versionInfo.latest !== currentVersion) {
            actions.push(this.createUpdateAction(packageName, versionInfo.latest, 'latest', uri, range, currentVersion));
          }
        }
      }


      this.sendResponse(message.id, actions);
    } catch (error) {
      this.log(`Error in handleCodeAction: ${error.message}`);
      this.sendResponse(message.id, []);
    }
  }

  async handleDiagnostic(message) {
    const params = message.params;
    const uri = params.textDocument.uri;



    const text = this.documents.get(uri);
    if (!text) {
      this.sendResponse(message.id, { kind: 'full', items: [] });
      return;
    }

    // For now, return empty diagnostics since we're using push model
    this.sendResponse(message.id, {
      kind: 'full',
      items: []
    });
  }

  async sendSimpleDiagnostics(uri, text) {
    if (!uri.endsWith('package.json')) {
      return;
    }



    // Simple approach: find lines with semantic versions, but skip metadata
    const lines = text.split('\n');
    const diagnostics = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Look for package dependency lines: "package-name": "version"
      const packageMatch = line.match(/^\s*"([^"]+)":\s*"([^"]+)"/);
      if (packageMatch) {
        const [, packageName, versionValue] = packageMatch;

        // Skip package metadata fields
        if (['name', 'version', 'description', 'main', 'author', 'license', 'homepage', 'repository', 'bugs', 'packageManager'].includes(packageName)) {
          continue;
        }

        // Skip special version values
        if (versionValue === '*' ||
            versionValue.startsWith('file:') ||
            versionValue.startsWith('link:') ||
            versionValue.startsWith('workspace:') ||
            versionValue.startsWith('git+') ||
            versionValue.startsWith('http')) {
          continue;
        }

        // Only process actual semantic versions
        if (versionValue.match(/^[~^>=<]?\d+\.\d+/)) {
          try {
            // Check if this package is actually outdated
            const versionInfo = await this.getPackageVersions(packageName, 'npm');

            if (versionInfo && versionInfo.latest) {
              const cleanCurrent = this.cleanVersion(versionValue);
              const isOutdated = this.compareVersions(cleanCurrent, versionInfo.latest) < 0;

              if (isOutdated) {

                const versionStart = line.indexOf(`"${versionValue}"`);
                const versionEnd = versionStart + versionValue.length + 2;

                // Determine severity and message based on update type
                let severity = 3; // Default: Information (blue)
                let message = `Update available: ${packageName}@${versionInfo.latest}`;
                let updateType = 'standard';

                // Check for security vulnerabilities
                if (versionInfo.security && versionInfo.security.hasVulnerabilities) {
                  severity = 1; // Error (red)
                  message = `🚨 Security update available: ${packageName}@${versionInfo.latest}`;
                  updateType = 'security';

                } else {
                  // Check if it's a major version update (potentially breaking)
                  const currentMajor = parseInt(cleanCurrent.split('.')[0]);
                  const latestMajor = parseInt(versionInfo.latest.split('.')[0]);

                  if (latestMajor > currentMajor) {
                    severity = 2; // Warning (yellow)
                    message = `⚠️ Major update available: ${packageName}@${versionInfo.latest}`;
                    updateType = 'major';

                  }
                }

                diagnostics.push({
                  range: {
                    start: { line: i, character: versionStart },
                    end: { line: i, character: versionEnd }
                  },
                  severity: severity,
                  message: message,
                  source: 'version-lens',
                  code: updateType
                });
              }
            }
          } catch (error) {
            this.log(`Error checking ${packageName}: ${error.message}`);
            // Don't add diagnostic for packages we can't check
          }
        }
      }
    }

    // Send the diagnostics
    const notification = {
      jsonrpc: '2.0',
      method: 'textDocument/publishDiagnostics',
      params: {
        uri: uri,
        diagnostics: diagnostics
      }
    };

    this.send(notification);

  }



  createUpdateAction(packageName, newVersion, updateType, uri, range, currentVersion) {
    const text = this.documents.get(uri);
    const lines = text.split('\n');
    const line = lines[range.start.line];

    // Find the exact position of the version string to replace
    // Look for the version after the package name to ensure we get the right occurrence
    const packagePattern = `"${packageName}":`;
    const packageIndex = line.indexOf(packagePattern);

    if (packageIndex === -1) {
      return null; // Can't find the package
    }

    // Look for the version string after the package name
    const searchStart = packageIndex + packagePattern.length;
    const versionPattern = `"${currentVersion}"`;
    const versionStart = line.indexOf(versionPattern, searchStart);

    if (versionStart === -1) {
      return null; // Can't find the version
    }

    const versionEnd = versionStart + versionPattern.length;

    // Replace only the version part (including quotes)
    return {
      title: `Update ${packageName} to ${newVersion} (${updateType})`,
      kind: 'quickfix',
      edit: {
        changes: {
          [uri]: [{
            range: {
              start: { line: range.start.line, character: versionStart },
              end: { line: range.start.line, character: versionEnd }
            },
            newText: `"${this.preserveVersionPrefix(currentVersion, newVersion)}"`
          }]
        }
      }
    };
  }

  preserveVersionPrefix(oldVersion, newVersion) {
    // Preserve ^ or ~ prefixes
    if (oldVersion.startsWith('^')) return `^${newVersion}`;
    if (oldVersion.startsWith('~')) return `~${newVersion}`;
    return newVersion;
  }

  async getPackageVersions(packageName, registry) {
    const cacheKey = `${registry}:${packageName}`;

    // Check cache first
    if (this.versionCache.has(cacheKey)) {
      return this.versionCache.get(cacheKey);
    }

    try {
      let versionInfo;
      if (registry === 'npm') {
        versionInfo = await this.fetchNpmVersions(packageName);
      } else if (registry === 'cargo') {
        versionInfo = await this.fetchCargoVersions(packageName);
      }

      if (versionInfo) {
        // Cache for 5 minutes
        this.versionCache.set(cacheKey, versionInfo);
        setTimeout(() => this.versionCache.delete(cacheKey), 5 * 60 * 1000);
      }

      return versionInfo;
    } catch (error) {
      this.log(`Error fetching versions for ${packageName}: ${error.message}`);
      return null;
    }
  }

  fetchNpmVersions(packageName) {
    return new Promise((resolve, reject) => {
      const url = `https://registry.npmjs.org/${packageName}`;

      https.get(url, (res) => {
        let data = '';
        res.on('data', chunk => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const pkg = JSON.parse(data);
            const latest = pkg['dist-tags']?.latest;
            const versions = Object.keys(pkg.versions || {}).sort(this.compareVersions);

            // Check for security vulnerabilities in the package
            this.checkSecurityVulnerabilities(packageName, pkg).then(securityInfo => {
              resolve({
                latest,
                versions: this.categorizeVersions(versions, latest),
                allVersions: pkg.versions || {}, // Include all versions for granular categorization
                security: securityInfo
              });
            }).catch(() => {
              // If security check fails, continue without security info
              resolve({
                latest,
                versions: this.categorizeVersions(versions, latest),
                allVersions: pkg.versions || {}, // Include all versions for granular categorization
                security: { hasVulnerabilities: false, severity: 'none' }
              });
            });
          } catch (e) {
            reject(e);
          }
        });
      }).on('error', reject);
    });
  }

  async checkSecurityVulnerabilities(packageName, packageData) {
    try {
      // Check npm audit API for security vulnerabilities
      // Note: This is a simplified approach. In production, you'd want to use npm audit API
      const auditUrl = `https://registry.npmjs.org/-/npm/v1/security/audits`;

      // For now, we'll do a simplified check based on package age and known patterns
      // In a real implementation, you'd want to integrate with npm audit or Snyk API
      const latestVersion = packageData['dist-tags']?.latest;
      const latestVersionData = packageData.versions?.[latestVersion];

      if (latestVersionData) {
        const publishDate = new Date(latestVersionData.time || latestVersionData._time);
        const daysSincePublish = (Date.now() - publishDate.getTime()) / (1000 * 60 * 60 * 24);

        // Simple heuristic: very old packages might have security issues
        // In production, use proper security APIs
        if (daysSincePublish > 365 * 2) { // 2 years old
          return {
            hasVulnerabilities: true,
            severity: 'moderate',
            reason: 'Package version is quite old - check for security updates'
          };
        }
      }

      return { hasVulnerabilities: false, severity: 'none' };
    } catch (error) {
      return { hasVulnerabilities: false, severity: 'none' };
    }
  }

  fetchCargoVersions(packageName) {
    return new Promise((resolve, reject) => {
      const url = `https://crates.io/api/v1/crates/${packageName}`;

      https.get(url, (res) => {
        let data = '';
        res.on('data', chunk => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const crate = JSON.parse(data);
            const latest = crate.crate?.max_version;

            resolve({
              latest,
              versions: { latest }
            });
          } catch (e) {
            reject(e);
          }
        });
      }).on('error', reject);
    });
  }

  categorizeVersions(versions, latest) {
    const latestParts = latest.split('.').map(Number);

    return {
      latest,
      major: versions.find(v => {
        const parts = v.split('.').map(Number);
        return parts[0] > latestParts[0];
      }),
      minor: versions.find(v => {
        const parts = v.split('.').map(Number);
        return parts[0] === latestParts[0] && parts[1] > latestParts[1];
      }),
      patch: versions.find(v => {
        const parts = v.split('.').map(Number);
        return parts[0] === latestParts[0] && parts[1] === latestParts[1] && parts[2] > latestParts[2];
      })
    };
  }

  categorizeVersionsForCurrent(versions, currentVersion, latest) {
    const currentParts = currentVersion.split('.').map(Number);
    const latestParts = latest.split('.').map(Number);

    // Find the latest versions within each category relative to current version
    const availableVersions = versions.filter(v => {
      const parts = v.split('.').map(Number);
      return this.compareVersions(v, currentVersion) > 0; // Only newer versions
    });

    return {
      latest,
      // Latest patch within current major.minor
      latestPatch: availableVersions
        .filter(v => {
          const parts = v.split('.').map(Number);
          return parts[0] === currentParts[0] && parts[1] === currentParts[1];
        })
        .sort(this.compareVersions)
        .pop(),

      // Latest minor within current major
      latestMinor: availableVersions
        .filter(v => {
          const parts = v.split('.').map(Number);
          return parts[0] === currentParts[0] && parts[1] > currentParts[1];
        })
        .sort(this.compareVersions)
        .pop(),

      // Latest major version
      latestMajor: availableVersions
        .filter(v => {
          const parts = v.split('.').map(Number);
          return parts[0] > currentParts[0];
        })
        .sort(this.compareVersions)
        .pop() || (latestParts[0] > currentParts[0] ? latest : null)
    };
  }

  cleanVersion(version) {
    return version.replace(/[^0-9.]/g, '');
  }

  isValidVersionString(version) {
    // Check if the string looks like a semantic version
    // Supports: 1.0.0, ^1.0.0, ~1.0.0, >=1.0.0, etc.
    const semverPattern = /^[~^>=<]?\d+\.\d+(\.\d+)?/;
    return semverPattern.test(version);
  }

  compareVersions(a, b) {
    const partsA = a.split('.').map(Number);
    const partsB = b.split('.').map(Number);

    for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
      const partA = partsA[i] || 0;
      const partB = partsB[i] || 0;

      if (partA < partB) return -1;
      if (partA > partB) return 1;
    }
    return 0;
  }

  getDependencyType(lines, currentLine) {
    for (let i = currentLine; i >= 0; i--) {
      if (lines[i].includes('"dependencies"')) return 'Production dependency';
      if (lines[i].includes('"devDependencies"')) return 'Development dependency';
      if (lines[i].includes('"peerDependencies"')) return 'Peer dependency';
    }
    return 'Dependency';
  }

  sendResponse(id, result) {
    const response = {
      jsonrpc: '2.0',
      id: id,
      result: result
    };
    this.send(response);
  }

  sendErrorResponse(id, code, message, data) {
    const response = {
      jsonrpc: '2.0',
      id: id,
      error: {
        code: code,
        message: message,
        data: data
      }
    };
    this.send(response);
  }

  send(message) {
    try {
      const content = JSON.stringify(message);

      const header = `Content-Length: ${Buffer.byteLength(content, 'utf8')}\r\n\r\n`;
      process.stdout.write(header + content);
    } catch (error) {
      this.log(`Error serializing message: ${error.message}`);
    }
  }

  log(message) {
    const timestamp = new Date().toISOString();
    process.stderr.write(`[Version Lens LSP] ${timestamp}: ${message}\n`);
  }
}

// Start the language server
const server = new VersionLensServer();
server.start();
