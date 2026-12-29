export function optimisticCartChange<T extends {total:string;items:{id:string;quantity:number;lineTotal?:string}[]}>(cart:T,id:string,operation:"dec"|"inc"|"remove"):T|null;
