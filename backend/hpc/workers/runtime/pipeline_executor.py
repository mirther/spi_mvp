from typing import Any

from workers.registry import get_module
from workers.runtime.working_dataset import WorkingDataset


def execute_pipeline(request: dict[str, Any], context: Any) -> dict[str, Any]:
    """Execute the module list in the order already calculated by the backend.

    The worker deliberately does not re-sort or re-validate the graph. It follows
    request['execution_order'] exactly; module exceptions propagate to runner.py
    and become the SLURM stderr traceback.
    """
    modules_by_node = {
        module["node_id"]: module
        for module in request["modules"]
    }

    current_dataset: WorkingDataset | None = None
    module_results: list[dict[str, Any]] = []

    for step_number, node_id in enumerate(request["execution_order"], start=1):
        module_request = modules_by_node[node_id]
        module_id = module_request["module_id"]
        parameters = module_request.get("parameters") or {}
        registration = get_module(module_id)

        print(
            f"[SPI] Step {step_number}/{len(request['execution_order'])}: "
            f"{module_id} (node {node_id})",
            flush=True,
        )

        if registration.input_kind == "none":
            result = registration.execute(parameters, context=context)
        elif registration.input_kind == "working_dataset":
            if current_dataset is None:
                raise RuntimeError(
                    f"Module '{module_id}' requires a WorkingDataset, but no earlier module produced one."
                )
            result = registration.execute(current_dataset, parameters, context=context)
        else:
            raise RuntimeError(
                f"Unsupported input kind '{registration.input_kind}' for module '{module_id}'."
            )

        if registration.output_kind == "working_dataset":
            if not isinstance(result, WorkingDataset):
                raise TypeError(
                    f"Module '{module_id}' was expected to return WorkingDataset, "
                    f"got {type(result).__name__}."
                )
            current_dataset = result
            recorded_result: dict[str, Any] = current_dataset.summary()
        elif registration.output_kind == "file":
            if not isinstance(result, dict):
                raise TypeError(
                    f"Module '{module_id}' was expected to return a result dictionary."
                )
            recorded_result = result
        else:
            recorded_result = {"result_type": type(result).__name__}

        module_results.append(
            {
                "node_id": node_id,
                "module_id": module_id,
                "status": "completed",
                "result": recorded_result,
            }
        )
        print(f"[SPI] Completed {module_id} (node {node_id}).", flush=True)

    return {
        "status": "completed",
        "project_id": request["project_id"],
        "run_id": request["run_id"],
        "execution_order": list(request["execution_order"]),
        "modules": module_results,
    }
