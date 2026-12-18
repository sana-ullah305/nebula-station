/**
 * @fileoverview JSON Schema validation utility
 * @license MIT
 */

/**
 * Validate value against JSON Schema (subset)
 * @param {any} value
 * @param {object} schema
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateSchema(value, schema) {
  const errors = [];
  
  function checkType(val, expectedType, path) {
    if (expectedType === 'string' && typeof val !== 'string') {
      errors.push(`${path}: expected string, got ${typeof val}`);
    } else if (expectedType === 'number' && typeof val !== 'number') {
      errors.push(`${path}: expected number, got ${typeof val}`);
    } else if (expectedType === 'boolean' && typeof val !== 'boolean') {
      errors.push(`${path}: expected boolean, got ${typeof val}`);
    } else if (expectedType === 'object' && (typeof val !== 'object' || val === null || Array.isArray(val))) {
      errors.push(`${path}: expected object, got ${Array.isArray(val) ? 'array' : typeof val}`);
    } else if (expectedType === 'array' && !Array.isArray(val)) {
      errors.push(`${path}: expected array, got ${typeof val}`);
    }
  }
  
  function validate(val, sch, path = 'root') {
    if (sch.type) {
      const types = Array.isArray(sch.type) ? sch.type : [sch.type];
      if (!types.some(t => {
        if (t === 'null') return val === null;
        if (t === 'array') return Array.isArray(val);
        return typeof val === t;
      })) {
        errors.push(`${path}: expected type ${types.join('|')}, got ${val === null ? 'null' : Array.isArray(val) ? 'array' : typeof val}`);
        return;
      }
    }
    
    if (sch.enum && !sch.enum.includes(val)) {
      errors.push(`${path}: value must be one of ${sch.enum.join(', ')}`);
    }
    
    if (sch.const !== undefined && val !== sch.const) {
      errors.push(`${path}: must equal ${JSON.stringify(sch.const)}`);
    }
    
    if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
      if (sch.properties) {
        for (const [key, propSchema] of Object.entries(sch.properties)) {
          if (val[key] !== undefined) {
            validate(val[key], propSchema, `${path}.${key}`);
          } else if (sch.required?.includes(key)) {
            errors.push(`${path}: missing required property '${key}'`);
          }
        }
      }
      
      if (sch.additionalProperties === false && sch.properties) {
        for (const key of Object.keys(val)) {
          if (!sch.properties[key]) {
            errors.push(`${path}: additional property '${key}' not allowed`);
          }
        }
      }
    }
    
    if (Array.isArray(val) && sch.items) {
      for (let i = 0; i < val.length; i++) {
        validate(val[i], sch.items, `${path}[${i}]`);
      }
    }
    
    if (typeof val === 'string') {
      if (sch.minLength !== undefined && val.length < sch.minLength) {
        errors.push(`${path}: string too short (min ${sch.minLength})`);
      }
      if (sch.maxLength !== undefined && val.length > sch.maxLength) {
        errors.push(`${path}: string too long (max ${sch.maxLength})`);
      }
      if (sch.pattern && !new RegExp(sch.pattern).test(val)) {
        errors.push(`${path}: string does not match pattern`);
      }
    }
    
    if (typeof val === 'number') {
      if (sch.minimum !== undefined && val < sch.minimum) {
        errors.push(`${path}: number below minimum ${sch.minimum}`);
      }
      if (sch.maximum !== undefined && val > sch.maximum) {
        errors.push(`${path}: number above maximum ${sch.maximum}`);
      }
    }
  }
  
  validate(value, schema);
  return { valid: errors.length === 0, errors };
}

/**
 * Create a simple schema validator for tool inputs
 * @param {object} schema
 * @returns {Function}
 */
export function createValidator(schema) {
  return (value) => validateSchema(value, schema);
}

export default { validateSchema, createValidator };
