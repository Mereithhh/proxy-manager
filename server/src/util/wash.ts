export const removeDoc = (obj: any) => {
  if (obj._doc) {
    return { ...obj._doc };
  } else {
    return obj;
  }
};
