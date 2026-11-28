/** Freeze validated serving data once, so server reads can safely share history. */
export function freezeReadOnly<T>(value:T):T{
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const child of Object.values(value))freezeReadOnly(child);
    Object.freeze(value);
  }
  return value;
}
