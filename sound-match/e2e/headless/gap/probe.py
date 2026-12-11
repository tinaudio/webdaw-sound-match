"""solve.onnx with more outputs, for finding where two runtimes part. The arithmetic is untouched: outputs are added.

    python probe.py --bundle <dir> --out <probe.onnx> [--body <regex>] [--main <regex>] [--mend]
Always added: `trajectory` (the state after every step, a scan output of the solver's Loop), `velocity` (the guided
velocity of every step) and `pre:<name>` for every tensor the loop body reads from the graph around it that is not
a constant (the conditioning, the sketch tokens, the guidance weights, the step size).
--body adds `body:<name>` (one row per step) for every float tensor of the loop body whose name matches;
--main adds `main:<name>` for every float tensor before the loop whose name matches.
--mend is the one option that changes arithmetic, to test the two causes README.md names; each change is an identity
in exact arithmetic:
  the pitch network's first LayerNormalization (layer_norm_16) gets its row minus the row's mean;
  the centroid's spectrum (conv1d_3) is multiplied by 2 ** 48 before it is squared, numerator and denominator alike.
"""

import argparse
import json
import re
from pathlib import Path

import onnx
from onnx import TensorProto, helper

STATE_NEXT, VELOCITY = "add_133_while_loop_body_graph_0", "add_132"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--body")
    parser.add_argument("--main")
    parser.add_argument("--mend", action="store_true")
    args = parser.parse_args()
    manifest = json.loads((args.bundle / "manifest.json").read_text())
    model = onnx.shape_inference.infer_shapes(onnx.load(args.bundle / manifest["graphs"][0]["file"]))
    graph = model.graph
    (loop,) = [node for node in graph.node if node.op_type == "Loop"]
    body = loop.attribute[0].g
    assert STATE_NEXT in [output.name for output in body.output], "the loop body is not the one this was written for"
    assert any(VELOCITY in node.output for node in body.node)
    kinds = {info.name: info.type.tensor_type.elem_type for g in (graph, body) for info in [*g.value_info, *g.output, *g.input]}

    def scan(inner, outer):
        """A body tensor as a scan output of the loop and an output of the graph."""
        body.node.append(helper.make_node("Identity", [inner], [f"{outer}/step"]))
        body.output.append(helper.make_tensor_value_info(f"{outer}/step", kinds.get(inner, TensorProto.FLOAT), None))
        loop.output.append(outer)
        graph.output.append(helper.make_tensor_value_info(outer, kinds.get(inner, TensorProto.FLOAT), None))

    def tap(name, outer):
        graph.node.insert(list(graph.node).index(loop), helper.make_node("Identity", [name], [outer]))
        graph.output.append(helper.make_tensor_value_info(outer, kinds[name], None))

    if args.mend:
        import numpy as np
        from onnx import numpy_helper

        def before(consumer, name, nodes):
            """Put nodes ahead of the node that reads `name` and make it read `name`/mended."""
            (reader,) = [node for node in graph.node if node.output and node.output[0] == consumer]
            reader.input[list(reader.input).index(name)] = f"{name}/mended"
            for node in reversed(nodes):
                graph.node.insert(list(graph.node).index(reader), node)

        graph.initializer.append(numpy_helper.from_array(np.array([-1], np.int64), "mend/last"))
        graph.initializer.append(numpy_helper.from_array(np.array(2.0**48, np.float32), "mend/scale"))
        before("layer_norm_16", "view_74", [helper.make_node("ReduceMean", ["view_74", "mend/last"], ["view_74/mean"], keepdims=1),
                                            helper.make_node("Sub", ["view_74", "view_74/mean"], ["view_74/mended"])])
        before("split_2_split_0", "conv1d_3", [helper.make_node("Mul", ["conv1d_3", "mend/scale"], ["conv1d_3/mended"])])

    made = {output for node in body.node for output in node.output} | {given.name for given in body.input}
    constants = {constant.name for constant in graph.initializer}
    read = sorted({name for node in body.node for name in node.input if name} - made - constants)
    scan(STATE_NEXT, "trajectory")
    scan(VELOCITY, "velocity")
    for name in read:
        tap(name, f"pre:{name}")
    if args.body:
        for name in [output for node in list(body.node) for output in node.output]:
            if re.search(args.body, name) and kinds.get(name) == TensorProto.FLOAT and not name.endswith("/step"):
                scan(name, f"body:{name}")
    if args.main:
        for name in [output for node in list(graph.node) if node is not loop for output in node.output]:
            if re.search(args.main, name) and kinds.get(name) == TensorProto.FLOAT and ":" not in name:
                tap(name, f"main:{name}")
    del graph.value_info[:]
    del body.value_info[:]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, args.out)
    print(f"{args.out}: {len(graph.output)} outputs")


if __name__ == "__main__":
    main()
