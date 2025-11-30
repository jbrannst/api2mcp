#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

/**
 * OpenAPI to Kong Deck Configuration Generator
 * Converts OpenAPI 3.x specifications to Kong Deck configuration with ai-mcp-proxy plugin
 */

class OpenAPIToKongConverter {
  constructor() {
    this.config = {
      formatVersion: "3.0"
    };
  }

  /**
   * Parse OpenAPI YAML file
   */
  parseOpenAPI(filePath) {
    try {
      const fileContent = fs.readFileSync(filePath, 'utf8');
      return yaml.load(fileContent);
    } catch (error) {
      throw new Error(`Failed to parse OpenAPI file: ${error.message}`);
    }
  }

  /**
   * Extract service configuration from OpenAPI spec
   */
  extractServiceConfig(openapi) {
    const title = openapi.info?.title || 'API';
    const serviceName = this.slugify(title);
    const serviceUrl = openapi.servers?.[0]?.url;

    if (!serviceUrl) {
      throw new Error('No server URL found in OpenAPI specification');
    }

    return {
      name: serviceName,
      url: serviceUrl,
      title: title
    };
  }

  /**
   * Convert string to URL-safe slug
   */
  slugify(text) {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  /**
   * Extract tools from OpenAPI paths
   */
  extractTools(openapi) {
    const tools = [];
    const paths = openapi.paths || {};

    for (const [pathPattern, pathItem] of Object.entries(paths)) {
      for (const [method, operation] of Object.entries(pathItem)) {
        if (!['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method.toLowerCase())) {
          continue;
        }

        const tool = this.createTool(pathPattern, method.toUpperCase(), operation);
        if (tool) {
          tools.push(tool);
        }
      }
    }

    return tools;
  }

  /**
   * Create a single tool configuration from OpenAPI operation
   */
  createTool(pathPattern, method, operation) {
    const summary = operation.summary || `${method} ${pathPattern}`;
    const description = operation.description || summary;
    
    // Convert OpenAPI path pattern to Kong path (remove leading slash)
    let kongPath = pathPattern.startsWith('/') ? pathPattern.slice(1) : pathPattern;
    
    // Handle root path - should be '/' not empty string
    if (kongPath === '') {
      kongPath = '/';
    }
    
    // Extract only required path parameters (ignore query parameters)
    const pathParameters = this.extractPathParameters(operation.parameters || []);

    const tool = {
      description: description,
      annotations: {
        title: summary
      },
      method: method,
      path: kongPath
    };

    // Add parameters only if there are path parameters
    if (pathParameters.length > 0) {
      tool.parameters = pathParameters;
    }

    return tool;
  }

  /**
   * Extract only required path parameters from OpenAPI parameters
   */
  extractPathParameters(parameters) {
    return parameters
      .filter(param => param.in === 'path' && param.required === true)
      .map(param => ({
        in: 'path',
        name: param.name,
        required: true,
        schema: param.schema || { type: 'string' }
      }));
  }

  /**
   * Generate Kong Deck configuration
   */
  generateKongConfig(openapi) {
    const serviceConfig = this.extractServiceConfig(openapi);
    const tools = this.extractTools(openapi);

    const routeName = `mcp-${serviceConfig.name}`;
    const routePath = `/mcp/${serviceConfig.name}`;

    const config = {
      _format_version: this.config.formatVersion,
      services: [
        {
          name: serviceConfig.name,
          url: serviceConfig.url,
          routes: [
            {
              name: routeName,
              paths: [routePath],
              strip_path: true,
              plugins: [
                {
                  name: 'ai-mcp-proxy',
                  instance_name: `mcp-proxy-${serviceConfig.name}`,
                  config: {
                    mode: 'conversion-listener',
                    logging: {
                      log_payloads: true,
                      log_statistics: true
                    },
                    server: {
                      tag: null,
                      timeout: 60000
                    },
                    tools: tools
                  },
                  tags: ['ai-gateway-mcp']
                }
              ]
            }
          ]
        }
      ]
    };

    return config;
  }

  /**
   * Convert configuration to YAML string
   */
  toYAML(config) {
    return yaml.dump(config, {
      indent: 2,
      lineWidth: -1,
      noRefs: true,
      sortKeys: false
    });
  }

  /**
   * Main conversion method
   */
  convert(inputFile, outputFile = null) {
    try {
      console.log(`Reading OpenAPI specification from: ${inputFile}`);
      const openapi = this.parseOpenAPI(inputFile);
      
      console.log(`Generating Kong configuration for: ${openapi.info?.title || 'API'}`);
      const kongConfig = this.generateKongConfig(openapi);
      
      const yamlOutput = this.toYAML(kongConfig);
      
      if (outputFile) {
        fs.writeFileSync(outputFile, yamlOutput);
        console.log(`Kong Deck configuration written to: ${outputFile}`);
      } else {
        console.log('\n--- Kong Deck Configuration ---\n');
        console.log(yamlOutput);
      }
      
      return yamlOutput;
    } catch (error) {
      console.error(`Error: ${error.message}`);
      process.exit(1);
    }
  }
}

// CLI Interface
function main() {
  const args = process.argv.slice(2);
  
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    console.log(`
OpenAPI to Kong Deck Configuration Generator

Usage:
  node openapi-to-kong.js <input-file> [output-file]

Arguments:
  input-file   Path to OpenAPI YAML file
  output-file  Optional output file path (prints to stdout if not provided)

Examples:
  node openapi-to-kong.js api.yaml
  node openapi-to-kong.js api.yaml kong-config.yaml
`);
    process.exit(0);
  }

  const inputFile = args[0];
  const outputFile = args[1];

  if (!fs.existsSync(inputFile)) {
    console.error(`Error: Input file '${inputFile}' does not exist`);
    process.exit(1);
  }

  const converter = new OpenAPIToKongConverter();
  converter.convert(inputFile, outputFile);
}

// Run CLI if this file is executed directly
if (require.main === module) {
  main();
}

module.exports = OpenAPIToKongConverter;
